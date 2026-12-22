/**
 * One line per decision, written in batches. The gate never waits for it: `record()` only queues,
 * and a log that cannot be written affects nothing but the log.
 *
 * A call's result comes later, on a line of its own, joined to its decision by Pi's call id. `record()` is the one
 * way in for every line, which it masks, then shortens; every reading folds the lines (`fold`) into one decision with an
 * optional result, so no reader merges them, and a result is never counted as a decision. A crash between the two leaves
 * the decision.
 *
 * Several Pi processes write it at once. Each entry goes to the file of its own day, `log.<YYYY-MM-DD>.jsonl`, and no
 * file is ever renamed, so what a file holds is told by its name (as Codex's daily log files are: a shared file renamed by whichever process found it full cannot be read back reliably).
 */
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, open, readdir, stat, unlink, readFile } from "node:fs/promises";
import { join } from "node:path";

import { redactCommand, redactInput, redactText } from "../redact/index.ts";
import { countedPart, type Counted } from "./allowed-counts.ts";
import { namesOnePush, namesOneScript } from "./evaluate/script-names.ts";

export interface AuditEntry {
  /** Its place among this process's lines (`record`): the time cannot tell two lines of one millisecond apart. */
  order?: number;
  /** Which entry this is: text cannot tell, two calls can read the same once their secrets are hidden. Given by `record()`. */
  id?: string;
  /** A decision has none; see `AuditResult` and `AuditSessionStart`. */
  kind?: undefined;
  time: string;
  /** Pi's call id, as its session record has it. */
  call?: string;
  /** The rules' version when this was decided: the same rules give the same one, in every Pi process. */
  rules?: string;
  /** How the call ran, when that is known. Added by reading; not on the decision's line in the file. */
  result?: AuditResult;
  session?: string;
  /** The project the call was made in, so that a habit can be told from another project's. */
  project?: string;
  tool: string;
  /** What happened to the call. */
  outcome: "allow" | "deny";
  /** The decision of `evaluate()` and its reason code. */
  decision: string;
  reason: string;
  /** Who decided: a rule, a built-in default, the user, or the delegate. */
  /** `pass`: You Shall Pass let it through. */
  by: "rule" | "default" | "user" | "delegate" | "pass" | "error" | "sandbox";
  /** For a question: milliseconds from the prompt to the answer. */
  waited?: number;
  /** The user's answer, when asked. */
  answer?: string;
  /** The command or the paths, whole when recorded: `record()` hides what is secret in it, then cuts it short. Never the full input unless debugging is on. */
  summary: string;
  /** How many lines the command had, when more than one: the summary may be cut short. */
  lines?: number;
  paths?: string[];
  /** The rule that would have settled a question, so that the log page can offer to add it. Kept in memory only: it can hold a whole command. */
  suggestion?: unknown;
  /** Every rule the question offered, a tool's with what the tool was then. The file keeps those that hold no argument of the call. */
  offered?: unknown[];
  /** Approve for me's judgement of the question, when it was on. */
  delegate?: unknown;
  /** The user was asked although these allow rules of theirs (`CommandRule.id`) held for the command. Ids only, no text of a rule. */
  overruled?: string[];
  /** A call let through: the allow rules of the user's (`CommandRule.id`) that held for a command of it. */
  allowedBy?: string[];
  input?: unknown;
}

/** How a command ended. A nonzero code does not mean that the sandbox blocked it. */
export type CommandEnd = { end: "exited"; code: number } | { end: "timed-out" | "cancelled" | "not-started" | "unknown"; code?: undefined };

type CommandList = "opened" | "sites" | "blockedPaths" | "blockedSites";

/**
 * What is known of a command while the sandbox's switch is on, or run with the secrets closed without it (* `secrets-closed`, which records nothing about what was stopped). No blocked record does not prove that nothing was blocked.
 */
export type CommandRun = CommandEnd & {
  where: "inside" | "outside" | "secrets-closed";
  /** The folders opened for this call. */
  opened?: string[];
  /** The sites allowed while it ran, and those blocked: the package does not say which command reached a site. */
  sites?: string[];
  blockedPaths?: string[];
  blockedSites?: string[];
  /** How many of each list were left out. Given by `record()`. */
  more?: Partial<Record<CommandList, number>>;
};

/** How an allowed call ran, on its own line; never its output. */
export interface AuditResult {
  kind: "result";
  /** As `AuditEntry.order`. */
  order?: number;
  id?: string;
  /** When it ended. */
  time: string;
  started: string;
  ms: number;
  session?: string;
  /** Pi's call id: which decision this is the result of. */
  call: string;
  /** What Pi's `tool_result` said. */
  error: boolean;
  /** For a command run while the sandbox's switch is on. */
  command?: CommandRun;
}

/** Which version of the extension ran, once per session start. */
export interface AuditSessionStart {
  kind: "session";
  id?: string;
  time: string;
  session?: string;
  commit: string;
}

type AuditLine = AuditEntry | AuditResult | AuditSessionStart;

export interface AuditLogSummary {
  written: number;
  /** Entries lost because the log could not be written. */
  lost: number;
  lastError?: string;
}

export interface AuditLog {
  /** The one way in, for every line: queued, hidden and shortened here. */
  /** A decision's entry comes back as it is kept, its secrets hidden. */
  record(line: AuditLine): AuditEntry | void;
  /** Writes what is queued. Used at session end with a time limit by the caller. */
  flush(): Promise<void>;
  summary(): AuditLogSummary;
  /** The most recent entries still in memory, newest last; each with its result, when known. */
  recent(): readonly AuditEntry[];
  /** The last `count` decisions of the log, each with its result, this session's and earlier ones, newest last; an entry still in memory is taken from there, whole, and one that could not be written is kept. */
  latest(count: number): Promise<AuditEntry[]>;
  /** How many decisions are at or after `time` (an ISO time), with what could not be written. */
  countSince(time: string): Promise<number>;
  /** Of every decision the log holds, this session's included, what the counts of `allowed-counts.ts` read, oldest first. Empty when it cannot be read. */
  forCounts(): Promise<Counted[]>;
}

export interface AuditLogOptions {
  directory: string;
  /** Above this the oldest days go, never today's. */
  maxTotalBytes?: number;
  flushAfterMs?: number;
  flushAtBytes?: number;
  /** The clock, for tests. */
  now?: () => number;
}

/**
 * A command rule names a program and at most its subcommand (`npm`, `git commit`). One that was taken
 * from a whole line, as for `./deploy --token …`, is longer or starts with a path, and stays out of the file.
 */
function holdsNoArgument(offered: unknown): boolean {
  const rule = offered as { kind?: unknown; prefix?: unknown } | null;
  if (typeof rule !== "object" || rule === null) return false;
  if (rule.kind === "tool") return true;
  // A directory's path is what counts the habit: hidden it would count as another, so one that holds a secret stays out.
  if (rule.kind === "directory") return typeof (rule as { path?: unknown }).path === "string" && redactText((rule as { path: string }).path) === (rule as { path: string }).path;
  // A program and its subcommand, or a package manager's `run` and the script's name: names, not values.
  if (rule.kind !== "command" || !Array.isArray(rule.prefix) || !rule.prefix.length || !rule.prefix.every((word) => typeof word === "string")) return false;
  const words: string[] = rule.prefix;
  // A push that names its branch: names too, of a remote and of branches, with the options between them.
  if (namesOnePush(words)) return words.every((word) => /^[\w./:-]{1,100}$/.test(word) && redactText(word) === word);
  return (words.length <= 2 || namesOneScript(words)) && words.every((word) => /^[A-Za-z0-9][\w.:@+-]{0,39}$/.test(word));
}

/** What tells a file from another, and from itself after a change. */
interface Stamp { ino: number; size: number; mtimeMs: number }
const same = (a: Stamp, b: Stamp) => a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
/** A file of one day. */
interface DayFile extends Stamp { name: string; day: string }
/** What a day's file gave the counts, as it was then; `upTo`: the byte after its last whole line. */
interface Reading extends Stamp { upTo: number; decisions: readonly { key: string; time: string }[]; counted: readonly Counted[] }
const DAY_FILE = /^log\.(\d{4}-\d{2}-\d{2})\.jsonl$/;
const byTime = (a: { time: string }, b: { time: string }) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
/** Which of two lines of one process came later, by time and within one millisecond by `order`. */
const byOrder = (a: { time: string; order?: number }, b: { time: string; order?: number }) => byTime(a, b) || (a.order ?? 0) - (b.order ?? 0);

const MAX_PATHS = 20;
const MAX_PATH_LENGTH = 200;
const MAX_SUMMARY = 200;
/** The longest command read for secrets: reading takes seconds at a megabyte. A longer one keeps only a plain program name: cut, it could stop inside a quote and no longer be read as a command. */
const MAX_READ = 64 * 1024;

/**
 * An entry as the log keeps it: what the masking of text sent to a model would hide stays out of the file and of the
 * entry in memory. Hidden before it is cut, so that a cut cannot leave a part of a secret. A rule offered is
 * not hidden: it stays in memory, and the file keeps only those without an argument of the call.
 */
function hidden(entry: AuditEntry): AuditEntry {
  const program = /^[\w./+-]{1,64}(?=\s)/.exec(entry.summary)?.[0];
  const summary = entry.summary.length > MAX_READ ? `${program ? redactCommand(program) : entry.tool}…` : redactCommand(entry.summary);
  return {
    ...entry,
    summary: summary.length > MAX_SUMMARY ? `${summary.slice(0, MAX_SUMMARY - 1)}…` : summary,
    ...(entry.paths ? { paths: entry.paths.map((path) => path.replace(/(?<=^\w+:).*/s, redactText)) } : {}),
    ...(entry.delegate === undefined ? {} : { delegate: redactInput(entry.delegate) }),
    ...(entry.input === undefined ? {} : { input: redactInput(entry.input) }),
  };
}

/** Text of a result as the file keeps it: no secret, no control character, not longer than a path can sensibly be. */
const shortened = (item: string) => {
  const plain = (item.length > MAX_READ ? "…" : redactText(item)).replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ");
  return plain.length > MAX_PATH_LENGTH ? `${plain.slice(0, MAX_PATH_LENGTH)}…` : plain;
};
const LISTS = ["opened", "sites", "blockedPaths", "blockedSites"] as const;

/** A command's record, field by field: nothing else that was handed in reaches the file. A list that cannot be read is left out. */
function hiddenRun(run: CommandRun): CommandRun {
  const end = (run.end === "exited" ? { end: run.end, code: run.code } : { end: run.end }) as CommandEnd;
  const lists: Partial<Record<CommandList, string[]>> = {};
  const more: Partial<Record<CommandList, number>> = {};
  for (const name of LISTS) {
    const items = run[name];
    if (!items?.length) continue;
    try {
      lists[name] = items.slice(0, MAX_PATHS).map(shortened);
      if (items.length > MAX_PATHS) more[name] = items.length - MAX_PATHS;
    } catch { /* text that cannot be read is not written */ }
  }
  return { where: run.where, ...end, ...lists, ...(Object.keys(more).length ? { more } : {}) };
}

const hiddenResult = (line: AuditResult): AuditResult => ({
  kind: "result", time: line.time, ...(line.order === undefined ? {} : { order: line.order }), started: line.started, ms: line.ms, ...(line.session === undefined ? {} : { session: line.session }), call: line.call, error: line.error,
  ...(line.command ? { command: hiddenRun(line.command) } : {}),
});

const isDecision = (line: AuditLine): line is AuditEntry => line.kind === undefined;
const isResult = (line: AuditLine): line is AuditResult => line.kind === "result";

/**
 * The lines as a reader gets them: the decisions, oldest first, each with its result. A result belongs to the latest
 * allowed decision of its session and call id before it that has none: an id can come back (another session, a provider
 * that numbers them), a decision can be written after its result (it waited for Approve for me) and a result can be in
 * a later day's file. Taken by time, not by the order in the file. One without its decision (its day was removed) is dropped.
 */
function fold(lines: readonly AuditLine[]): AuditEntry[] {
  const decisions = lines.filter(isDecision).sort(byOrder);
  const results = lines.filter(isResult);
  if (!results.length) return decisions;
  const keyOf = (line: { session?: string; call?: string }) => JSON.stringify([line.session ?? null, line.call]);
  const open = new Map<string, number[]>();
  decisions.forEach((entry, index) => {
    if (entry.call === undefined || entry.outcome !== "allow") return;
    const key = keyOf(entry);
    const waiting = open.get(key);
    if (waiting) waiting.push(index); else open.set(key, [index]);
  });
  const folded = [...decisions];
  for (const result of [...results].sort(byOrder)) {
    const waiting = open.get(keyOf(result));
    if (!waiting) continue;
    let at = waiting.length - 1;
    while (at >= 0 && byOrder(decisions[waiting[at]!]!, result) > 0) at--;
    // Written after its result in the same millisecond, or by a Pi from before `order`: the latest not later by time.
    if (at < 0) { at = waiting.length - 1; while (at >= 0 && decisions[waiting[at]!]!.time > result.time) at--; }
    if (at < 0) continue;
    const [index] = waiting.splice(at, 1);
    folded[index!] = { ...decisions[index!]!, result };
  }
  return folded;
}

export function createAuditLog(options: AuditLogOptions): AuditLog {
  const maxTotal = options.maxTotalBytes ?? 20 * 1024 * 1024;
  const flushAt = options.flushAtBytes ?? 64 * 1024;
  const now = options.now ?? Date.now;
  const today = () => new Date(now()).toISOString().slice(0, 10);
  /** The day an entry belongs to, by its own time; one without a time of day goes to today's file. */
  const dayOf = (entry: { time: string }) => (typeof entry.time === "string" && /^\d{4}-\d{2}-\d{2}T/.test(entry.time) ? entry.time.slice(0, 10) : today());
  let queue: string[] = [];
  let queued = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> = Promise.resolve();
  const recent: AuditEntry[] = [];
  /** The results still in memory, as `recent` has the decisions. */
  const recentResults: AuditResult[] = [];
  /** How many lines this process has written: tells lines of one millisecond apart. */
  let written = 0;
  let queuedEntries: AuditLine[] = [];
  /** Lines whose write failed, kept so the recent decisions still show them; the last 200. */
  const lostEntries: AuditLine[] = [];
  const state: AuditLogSummary = { written: 0, lost: 0 };

  const key = (entry: AuditLine) => entry.id ?? (isDecision(entry) ? `${entry.time} ${entry.tool} ${entry.summary}` : `${entry.time} ${entry.kind}`);
  const parse = (text: string): AuditLine[] => text.split("\n").flatMap((line) => {
    try { const entry: unknown = line ? JSON.parse(line) : undefined; return typeof entry === "object" && entry !== null && !Array.isArray(entry) ? [entry as AuditLine] : []; } catch { return []; }
  });
  const read = async (name: string) => parse(await readFile(join(options.directory, name), "utf8").catch(() => ""));

  /** The files of the days, newest first. */
  async function files(): Promise<DayFile[]> {
    const names = (await readdir(options.directory).catch(() => [] as string[])).filter((name) => DAY_FILE.test(name));
    const sized = await Promise.all(names.map(async (name) => {
      const info = await stat(join(options.directory, name)).catch(() => undefined);
      return info ? { name, day: DAY_FILE.exec(name)![1]!, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs } : undefined;
    }));
    return sized.filter((item): item is NonNullable<typeof item> => item !== undefined).sort((a, b) => (a.day < b.day ? 1 : -1));
  }

  /** What each day's file gave the counts, by name; a later reading waits for the one before it, and goes on from there. */
  const readings = new Map<string, Promise<Reading | undefined>>();

  /**
   * A day's file as the counts need it. Lines are only ever added to it, so only those added since the last reading are
   * read; one that is another file now, or that did not just grow, is read whole again. One that cannot be read gives
   * what it gave before, and is tried again the next time.
   */
  function reading(file: DayFile): Promise<Reading | undefined> {
    const next = (readings.get(file.name) ?? Promise.resolve(undefined)).then(async (before) => {
      if (before && same(before, file)) return before;
      const handle = await open(join(options.directory, file.name), "r").catch(() => undefined);
      if (!handle) return before;
      try {
        // As it is now: it may have grown since it was listed, or been read on meanwhile.
        const { ino, size, mtimeMs } = await handle.stat();
        if (before && same(before, { ino, size, mtimeMs })) return before;
        const grown = before && before.ino === ino && size > before.size ? before : undefined;
        const from = grown?.upTo ?? 0;
        const bytes = Buffer.alloc(size - from);
        let filled = 0;
        for (let got = -1; got && filled < bytes.length; filled += got) got = (await handle.read(bytes, filled, bytes.length - filled, from + filled)).bytesRead;
        // A line another Pi is still writing has no end yet: it is read once it has.
        const whole = bytes.subarray(0, filled).lastIndexOf("\n") + 1;
        const added = parse(bytes.toString("utf8", 0, whole)).filter(isDecision);
        return {
          ino, size, mtimeMs, upTo: from + whole,
          decisions: (grown?.decisions ?? []).concat(added.map((entry) => ({ key: key(entry), time: entry.time }))),
          counted: (grown?.counted ?? []).concat(added.flatMap((entry) => countedPart(entry) ?? [])),
        };
      } catch { return before; } finally { await handle.close().catch(() => undefined); }
    });
    readings.set(file.name, next);
    return next;
  }

  /** The days from `day` on as the counts need them, newest first: one file after the other, so that Pi goes on between two. */
  async function readDays(day = ""): Promise<Reading[]> {
    await write();
    const days = await files();
    for (const name of readings.keys()) if (!days.some((file) => file.name === name)) readings.delete(name);
    const found: Reading[] = [];
    for (const file of days.filter((item) => item.day >= day)) { const read = await reading(file); if (read) found.push(read); }
    return found;
  }

  /** Above the limit, the oldest days go; today's, and any later day, stays. */
  async function trim(): Promise<void> {
    const days = await files();
    let total = days.reduce((sum, item) => sum + item.size, 0);
    const keep = today();
    for (const item of [...days].reverse().filter((file) => file.day < keep)) {
      if (total <= maxTotal) return;
      await unlink(join(options.directory, item.name)).catch(() => undefined);
      total -= item.size;
    }
  }

  /**
   * The newest lines, from the files that may hold a decision at or after the time `from` names (a
   * rotation emptied the list), and those in memory that never reached a file. `from` is given only the decisions, oldest
   * first. A decision's result is never in an earlier file than the decision, so it is among these.
   */
  async function newest(from: (sorted: AuditEntry[]) => string | undefined): Promise<AuditLine[]> {
    await write();
    const days = await files();
    // Files are joined with concat: a day may hold more entries than one call can take as arguments.
    let entries: AuditLine[] = [];
    const needed = () => from(entries.filter(isDecision).sort(byTime));
    for (const file of days) {
      const time = needed();
      if (time !== undefined && file.day < time.slice(0, 10)) break;
      entries = entries.concat(await read(file.name));
    }
    // Those whose write failed are known by name, whenever it was.
    const written = new Set(entries.map(key));
    return [...entries, ...lostEntries.filter((entry) => !written.has(key(entry)))];
  }

  function write(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = undefined; }
    const lines = queue;
    const batch = queuedEntries;
    queue = [];
    queuedEntries = [];
    queued = 0;
    if (!lines.length) return writing;
    writing = writing.then(async () => {
      // Each day's lines to its own file; a day that cannot be written loses only its own lines.
      const byDay = new Map<string, number[]>();
      batch.forEach((entry, index) => { const day = dayOf(entry); byDay.set(day, [...(byDay.get(day) ?? []), index]); });
      for (const [day, indexes] of byDay) {
        try {
          await mkdir(options.directory, { recursive: true });
          await appendFile(join(options.directory, `log.${day}.jsonl`), indexes.map((index) => lines[index]).join(""), "utf8");
          state.written += indexes.length;
          state.lastError = undefined;
        } catch (error) {
          state.lost += indexes.length;
          lostEntries.push(...indexes.map((index) => batch[index]!));
          if (lostEntries.length > 200) lostEntries.splice(0, lostEntries.length - 200);
          state.lastError = error instanceof Error ? error.message : String(error);
        }
      }
      await trim().catch(() => undefined);
    });
    return writing;
  }

  /** Queued for the next write: `written` as the file keeps it, `line` as a reading of this session gets it. */
  function enqueue(toWrite: unknown, line: AuditLine): void {
    const text = `${JSON.stringify(toWrite)}\n`;
    queue.push(text);
    queuedEntries.push(line);
    queued += text.length;
    if (queued >= flushAt) void write();
    else if (!timer) { timer = setTimeout(() => void write(), options.flushAfterMs ?? 1000); timer.unref?.(); }
  }

  return {
    record(given) {
      if (given.kind !== undefined) {
        const id = randomBytes(8).toString("hex");
        const line: AuditLine = given.kind === "result" ? { ...hiddenResult({ ...given, order: ++written }), id } : { kind: given.kind, time: given.time, session: given.session, commit: given.commit, id };
        if (isResult(line)) { recentResults.push(line); if (recentResults.length > 200) recentResults.shift(); }
        enqueue(line, line);
        return undefined;
      }
      let entry: AuditEntry;
      const id = randomBytes(8).toString("hex");
      // Text that cannot be read is not written: the log says only which tool it was.
      const order = ++written;
      try { entry = { ...hidden(given), id, order }; } catch { entry = { ...given, id, order, summary: given.tool, paths: [], delegate: undefined, input: undefined }; }
      const trimmed = entry.paths && entry.paths.length > MAX_PATHS
        ? { ...entry, paths: [...entry.paths.slice(0, MAX_PATHS), `… ${entry.paths.length - MAX_PATHS} more`] } : entry;
      recent.push(trimmed);
      if (recent.length > 200) recent.shift();
      // The file holds a summary: no suggested command, and no path longer than a path can sensibly be
      // (an inline program is sometimes taken for one).
      const { suggestion: _memoryOnly, offered, ...summary } = trimmed;
      const safe = (offered ?? []).filter(holdsNoArgument);
      const kept = safe.length ? { ...summary, offered: safe } : summary;
      const toFile = kept.paths ? { ...kept, paths: kept.paths.map((path) => (path.length > MAX_PATH_LENGTH ? `${path.slice(0, MAX_PATH_LENGTH)}…` : path)) } : kept;
      enqueue(toFile, trimmed);
      return trimmed;
    },
    flush: write,
    summary: () => ({ ...state }),
    recent: () => fold([...recent, ...recentResults]),
    async latest(count) {
      const lines = await newest((sorted) => (sorted.length >= count ? sorted[sorted.length - count]!.time : undefined));
      const whole = new Map(recent.map((entry) => [key(entry), entry]));
      return fold(lines.map((line) => (isDecision(line) ? whole.get(key(line)) ?? line : line))).slice(-count);
    },
    async countSince(time) {
      const found = (await readDays(time.slice(0, 10))).flatMap((day) => day.decisions.filter((entry) => entry.time >= time));
      const lost = lostEntries.filter((line) => isDecision(line) && line.time >= time);
      if (!lost.length) return found.length;
      const written = new Set(found.map((entry) => entry.key));
      return found.length + lost.filter((line) => !written.has(key(line))).length;
    },
    // Only what reached a file: an entry kept in memory after a failed write is not history to count habits from.
    forCounts: async () => (await readDays()).flatMap((day) => day.counted).sort(byOrder),
  };
}
