/**
 * The modules of phase 5 that run a program, in the background: `pr` (gh) and `runtime` only in a project Pi trusts
 * (a saved /trust decision), and the user's own commands (`custom`), which run only once allowed, or are said when they
 * first run. Nothing here runs while drawing; `update` decides what runs, on the extension's events.
 */
import { allowedPath, changeChoices, type Choices, commandKey, type Mode, readChoices } from "./allowed.ts";
import type { Words } from "./copy.ts";
import type { PullRequest, Snapshot, Tone } from "./modules/types.ts";
import { createPoll, type Poll } from "./poll.ts";
import { CUSTOM, type Custom, placedIn, type Settings } from "./settings.ts";
import { clean } from "./text.ts";

export interface Run { readonly stdout: string; readonly code: number; readonly killed: boolean; readonly truncated: boolean }

export interface ExtrasOptions {
  exec(command: string, args: string[], how: { cwd: string; timeout: number; maxBuffer: number; signal: AbortSignal }): Promise<Run>;
  readonly cwd: string;
  readonly agentDir: string;
  settings(): Settings;
  /** Pi trusts the repository and every git folder it uses: gh may run (it runs git). */
  repositoryTrusted(): boolean;
  /** Pi trusts the folder itself: a runtime's version may be asked. */
  folderTrusted(): boolean;
  inRepository(): boolean;
  /** Whether a file is in the folder Pi works in, to tell which runtime the project uses. */
  has(name: string): boolean;
  notify(text: string, level: "info" | "warning"): void;
  changed(): void;
  later?: (work: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/** What one of the user's commands is doing now, for the check and the page. */
export interface CommandState {
  readonly name: string;
  readonly cmd: readonly string[];
  readonly every: number;
  /** The user allowed it on the page. */
  readonly allowed: boolean;
  /** Allowed, or `notify` is on: it may run. */
  readonly runs: boolean;
  /** A row places it and it is not hidden: only then it runs. */
  readonly placed: boolean;
  readonly output: string | undefined;
}

const TIMEOUT = 3000;
const GH_TIMEOUT = 5000;
const MAX_BUFFER = 64 * 1024;
/** gh asks GitHub: once a minute is enough. */
const PR_EVERY = 60_000;
/** Said once per Pi process for each command, also across `/reload` and sessions. */
const TOLD = Symbol.for("super-footer.told-commands");

/** Which runtime a project uses, by the file that marks it, and how to ask its version. */
const RUNTIMES: readonly { readonly marks: readonly string[]; readonly name: string; readonly program: string; readonly args: readonly string[] }[] = [
  { marks: ["package.json"], name: "node", program: "node", args: ["--version"] },
  { marks: ["pyproject.toml", "requirements.txt", ".python-version"], name: "python", program: "python3", args: ["--version"] },
  { marks: ["go.mod"], name: "go", program: "go", args: ["version"] },
  { marks: ["Cargo.toml"], name: "rust", program: "rustc", args: ["--version"] },
];

/** A command as the user wrote it, for a notice: words with a space quoted. */
export const spoken = (cmd: readonly string[]): string => cmd.map((word) => clean(/\s/.test(word) || !word ? JSON.stringify(word) : word)).join(" ");

const firstLine = (text: string) => clean(text.split("\n").find((line) => line.trim()) ?? "");

/** gh's check list as one word: a failure wins, then anything not finished, then all passed. */
export function checksOf(rollup: unknown): PullRequest["checks"] {
  if (!Array.isArray(rollup) || !rollup.length) return undefined;
  const states = rollup.map((check: { conclusion?: string; status?: string; state?: string }) => (check.state ?? check.conclusion ?? check.status ?? "").toUpperCase());
  if (states.some((state) => ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(state))) return "failed";
  if (states.some((state) => !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(state))) return "running";
  return "passed";
}

export function createExtras(options: ExtrasOptions, words: Words) {
  const told = ((globalThis as { [TOLD]?: Set<string> })[TOLD] ??= new Set());
  const allowedFile = allowedPath(options.agentDir);
  let choices: Choices = readChoices(allowedFile);
  /** Allowed by the user, or any command while `notify` is on. */
  const may = (key: string) => choices.allowed.has(key) || choices.mode === "notify";
  const how = (signal: AbortSignal, timeout = TIMEOUT) => ({ cwd: options.cwd, timeout, maxBuffer: MAX_BUFFER, signal });
  const ok = (run: Run) => run.code === 0 && !run.killed && !run.truncated;
  const timers = { later: options.later, cancel: options.cancel, changed: options.changed };

  const placed = (id: string) => placedIn(options.settings(), id);
  /** A runtime's version is asked once while it is wanted, not after every tool. */
  let runtimeAsked = false;

  const runtime = createPoll<Snapshot["runtime"]>({
    ...timers,
    run: async (signal) => {
      const found = RUNTIMES.find((one) => one.marks.some((mark) => options.has(mark)));
      if (!found) return undefined;
      const result = await options.exec(found.program, [...found.args], how(signal));
      const version = ok(result) ? /(\d+\.\d+(?:\.\d+)?)/.exec(result.stdout)?.[1] : undefined;
      return version ? { name: found.name, version } : undefined;
    },
  });

  const pr = createPoll<PullRequest>({
    ...timers,
    every: PR_EVERY,
    run: async (signal) => {
      const result = await options.exec("gh", ["pr", "view", "--json", "number,isDraft,statusCheckRollup"], how(signal, GH_TIMEOUT));
      if (!ok(result)) return undefined;
      const data = JSON.parse(result.stdout) as { number?: unknown; isDraft?: unknown; statusCheckRollup?: unknown };
      return typeof data.number === "number" ? { number: data.number, draft: data.isDraft === true, checks: checksOf(data.statusCheckRollup) } : undefined;
    },
  });

  /** Each placed, allowed command has one poll, made again when its words or its interval change. */
  const commands = new Map<string, { key: string; poll: Poll<string> }>();
  const commandOf = (entry: Custom) => ("cmd" in entry ? entry : undefined);

  /** `notify`: where what changed is said; the page that changed it gives its own, so it shows there. */
  function update(notify: ExtrasOptions["notify"] = options.notify): void {
    choices = readChoices(allowedFile);
    const settings = options.settings();
    if (placed("runtime") && options.folderTrusted()) { if (!runtimeAsked) runtime.request(); runtimeAsked = true; } else { runtime.clear(); runtimeAsked = false; }
    if (placed("pr") && options.inRepository() && options.repositoryTrusted()) pr.request(); else pr.clear();
    const wanted = new Set<string>();
    for (const [name, entry] of Object.entries(settings.custom)) {
      const command = commandOf(entry);
      if (!command || !placed(`${CUSTOM}${name}`)) continue;
      const key = commandKey(command.cmd);
      if (!choices.allowed.has(key)) {
        const id = `${choices.mode}:${key}`;
        if (choices.mode === "notify") {
          // Runs, and is said once. Kept as seen, not as allowed: back in `ask` it waits.
          if (!choices.seen.has(key) && !told.has(id)) {
            notify(words.notices.commandRuns(`${CUSTOM}${name}`, spoken(command.cmd), command.every), "warning");
            try { changeChoices(allowedFile, (next) => { next.seen.add(key); }); } catch { /* said again after a restart */ }
          }
          told.add(id);
        } else {
          if (!told.has(id)) notify(words.notices.commandWaits(`${CUSTOM}${name}`, spoken(command.cmd), command.every), "warning");
          told.add(id);
          continue;
        }
      }
      wanted.add(name);
      const kept = commands.get(name);
      const fullKey = `${key}@${command.every}`;
      if (kept?.key === fullKey) continue;
      kept?.poll.dispose();
      const poll = createPoll<string>({
        ...timers,
        every: command.every * 1000,
        run: async (signal) => {
          // Allowed when it runs, not only when its poll began: the user may have turned it off in another Pi window,
          // or in this one before the poll came again.
          const now = readChoices(allowedFile);
          if (now.mode !== "notify" && !now.allowed.has(key)) { queueMicrotask(update); return undefined; }
          const result = await options.exec(command.cmd[0]!, command.cmd.slice(1), how(signal));
          return ok(result) ? firstLine(result.stdout) || undefined : undefined;
        },
      });
      commands.set(name, { key: fullKey, poll });
      poll.request();
    }
    for (const [name, { poll }] of commands) {
      if (wanted.has(name)) continue;
      poll.dispose();
      commands.delete(name);
      options.changed();
    }
  }

  return {
    update,
    /** For the snapshot. */
    get runtime() { return runtime.value; },
    get pr() { return pr.value; },
    customShown(): Snapshot["custom"] {
      const shown = new Map<string, { readonly text: string; readonly tone: Tone } | "not allowed">();
      for (const [name, entry] of Object.entries(options.settings().custom)) {
        if ("text" in entry) { const text = clean(entry.text); if (text) shown.set(name, { text, tone: entry.tone }); continue; }
        const command = entry;
        if (!may(commandKey(command.cmd))) { shown.set(name, "not allowed"); continue; }
        const output = commands.get(name)?.poll.value;
        if (output) shown.set(name, { text: output, tone: command.tone });
      }
      return shown;
    },
    /** The user's commands, for the check and the page. */
    commands(): CommandState[] {
      return Object.entries(options.settings().custom).flatMap(([name, entry]) => {
        const command = commandOf(entry);
        if (!command) return [];
        return [{ name, cmd: command.cmd, every: command.every, allowed: choices.allowed.has(commandKey(command.cmd)), runs: may(commandKey(command.cmd)), placed: placed(`${CUSTOM}${name}`), output: commands.get(name)?.poll.value }];
      });
    },
    /** Whether a new command waits for a yes. */
    get mode(): Mode { return choices.mode; },
    /** From the page: the user allows a command or takes it back. Throws, writing nothing, when it cannot be saved. */
    allow(cmd: readonly string[], yes: boolean, notify?: ExtrasOptions["notify"]): void {
      changeChoices(allowedFile, (next) => { if (yes) next.allowed.add(commandKey(cmd)); else next.allowed.delete(commandKey(cmd)); });
      update(notify);
      options.changed();
    },
    /** From the page: ask before a new command runs, or run it and say so. */
    setMode(mode: Mode, notify?: ExtrasOptions["notify"]): void {
      changeChoices(allowedFile, (next) => { next.mode = mode; });
      update(notify);
      options.changed();
    },
    dispose(): void {
      runtime.dispose();
      pr.dispose();
      for (const { poll } of commands.values()) poll.dispose();
      commands.clear();
    },
  };
}

export type Extras = ReturnType<typeof createExtras>;
