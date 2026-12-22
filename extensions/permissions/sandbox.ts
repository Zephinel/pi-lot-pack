/**
 * The sandbox mode: with the switch on, Pi's bash runs its commands in
 * `@anthropic-ai/sandbox-runtime`, and the gate lets the sandbox take over some questions. Off, its bash runs commands
 * as Pi's own does. The switch is read when a session starts, and takes
 * effect at once when changed; the bash is registered before the session's first request.
 */
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createBashToolDefinition, createLocalBashOperations, getShellConfig, type BashOperations } from "@earendil-works/pi-coding-agent";

import type { CommandEnd, CommandRun } from "../../src/permissions/audit-log.ts";
import { resolveAbsolute } from "../../src/permissions/evaluate/paths.ts";
import { tooBroad } from "../../src/permissions/rules/directories.ts";
import type { Decision, PathFact, Rules } from "../../src/permissions/evaluate/types.ts";
import { coordinatorOf, noteKeepers, type Hold, type SandboxCoordinator, type SharedNote } from "../../src/permissions/sandbox/coordinator.ts";
import { filterEnvironment, secretKind } from "../../src/permissions/sandbox/environment.ts";
import { createReadOnlyFilter } from "../../src/permissions/sandbox/network.ts";
import { alwaysOutside, blockedBy, neverOpened, notAboutTheCommand, protectionsUnder, READ_ONLY_CLOSES, readOnlyHolds, sandboxAllows, sandboxConfig, untranslatable, writesRemote, xcrunCache, type Literal, type SandboxConfig } from "../../src/permissions/sandbox/policy.ts";
import { programsOnPath, secretsProfile, STORED_LOGINS } from "../../src/permissions/sandbox/secrets.ts";
import { CACHES, RECOMMENDED_SITES, SITE_GROUPS, groupsFor } from "../../src/permissions/sandbox/sites.ts";
import { holdsAsSeen, type Write } from "../../src/permissions/storage/document.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { createSettingsStore, type Read, type SettingsStore } from "../../src/permissions/storage/settings.ts";
import { isRecord } from "../../src/permissions/storage/shapes.ts";
import { told, type Told } from "../../src/permissions/system-error.ts";
import { text, type SessionOffer } from "./copy.ts";
import { toModel } from "./model-copy.ts";
import { removeAtEnd } from "../shared/capabilities.ts";
import { onStop } from "../shared/stop.ts";
import { environmentFor } from "./environment.ts";

type Custom = Partial<SandboxConfig> & { credentials?: { envVars: { name: string; mode: "deny" }[] } };

/** The part of `SandboxManager` this trial uses; a test hands in a stand-in. */
export interface SandboxBackend {
  initialize(config: SandboxConfig, ask?: (target: { host: string; port?: number }) => Promise<unknown>, monitor?: boolean): Promise<void>;
  wrapWithSandbox(command: string, binShell?: string, custom?: Custom, signal?: AbortSignal, options?: { commandId?: string; commandText?: string }): Promise<string>;
  getSandboxViolationStore(): { getViolationsForCommand(id: string): { line?: string }[] };
  /** Changes the configuration of the running sandbox: the proxy and the commands running keep going. */
  updateConfig?(config: SandboxConfig): void;
  reset(): Promise<void>;
  askCallbackDenyReason?: boolean;
}

/** What the guide got so far: its answers, and the variables ticked in the list that was left before Continue, which answer nothing yet. */
export type GuideAnswers = Partial<SandboxSettings> & { ticked?: readonly string[] };

/**
 * `keep`: variables put back (8.6). `writable`: caches a sandboxed command may write, such as `~/.npm` (16.1).
 * `domains`: sites the user allowed always. `outside`: commands that always run outside it. `groups`: groups
 * of sites; `allSites`: the full recommended list. `sshAgent`: the SSH agent's socket is open. `guided`: the
 * guide was gone through (8.4). `inPass`: commands still run in it in You Shall Pass, which asks nothing. User-level only.
 */
export interface SandboxSettings {
  enabled: boolean; keep?: string[]; writable?: string[]; domains?: string[]; outside?: string[];
  groups?: string[]; allSites?: boolean; sshAgent?: boolean; guided?: boolean; inPass?: boolean;
}

/** What became of a change to the sandbox's file: written, not written, or not written because another window changed what it was about. */
export type Saved = "saved" | "not-saved" | "changed";
/** The saved settings as a page showed them. */
export interface SandboxSeen { readonly document: Record<string, unknown> }

/** The lists of the sandbox's settings. */
export type SandboxList = "keep" | "writable" | "domains" | "outside" | "groups";
/**
 * A change to the sandbox's part of the saved settings: switches set, and items added to or taken from a
 * list. It is applied under the lock to what is saved then, so that what another Pi window saved meanwhile stays, and a
 * site or a variable it took back does not come back.
 */
export type SandboxEdit = Partial<Pick<SandboxSettings, "enabled" | "allSites" | "sshAgent" | "guided" | "inPass">> & {
  add?: Partial<Record<SandboxList, readonly string[]>>;
  remove?: Partial<Record<SandboxList, readonly string[]>>;
};
/** An edit as the writes it makes to the saved settings: each switch set, each item put in or taken out of its list. */
export const writesOfEdit = (edit: SandboxEdit): Write[] => {
  const { add = {}, remove = {}, ...switches } = edit;
  return [
    ...Object.entries(switches).map(([key, value]) => ({ path: ["sandbox", key], value })),
    ...Object.entries(remove).flatMap(([key, items]) => (items ?? []).map((item) => ({ path: ["sandbox", key], entry: item }))),
    ...Object.entries(add).flatMap(([key, items]) => (items ?? []).map((item) => ({ path: ["sandbox", key], entry: item, value: item }))),
  ];
};

type Run = { onData: (data: Buffer) => void; signal?: AbortSignal; timeout?: number };

export interface SandboxOptions {
  /** The limit a read-only tool set puts on commands now. */
  readOnly?: () => { network: boolean } | undefined;
  runtimeDir: string;
  /** The saved settings, shared with the rules. Default: those under `runtimeDir`. */
  settings?: SettingsStore;
  home: string;
  rules: () => Rules;
  register: (tool: Record<string, unknown>) => void;
  /** How many messages the user has written: a pause lasts until the next one. */
  message: () => number;
  /** Pi's shell settings, as its own bash gets them. */
  shell?: () => { shellPath?: string; commandPrefix?: string };
  platform?: string;
  load?: () => Promise<SandboxBackend>;
  /** The folder sandboxed commands keep temporary files in, their TMPDIR: `/tmp`; a test hands in its own. */
  temporary?: string;
  /** More sites a sandboxed command may reach: a test's own server. */
  domains?: readonly string[];
  /** Asks the user about a site not on the list; `signal` takes the question away once the commands are done. */
  /** `commands`: what runs in the sandbox now, which the question shows, read again when it is answered. */
  askSite?: (host: string, signal?: AbortSignal, commands?: () => readonly { command: string; keep?: (note: SharedNote) => void }[]) => Promise<"once" | "session" | "always" | "no" | "unasked">;
  /** Keeps a note for the model until the call it was for has run. */
  keepNote?: (call: string, note: SharedNote) => void;
  /** Told when a site allowed always could not be saved. */
  onSaveFailed?: () => void;
  /** Told once when commands could not run with the secrets closed. */
  onSecretsNotClosed?: () => void;
  /** Programs and the stored logins they open; a test hands in its own. */
  logins?: Readonly<Record<string, readonly string[]>>;
  /** The variables of Pi's process, which sandboxed commands start from; a test hands in its own. */
  environment?: () => Record<string, string | undefined>;
  /** The project's root, whose files suggest groups of sites (8.5); undefined until the session's files are read. */
  projectRoot?: () => string | undefined;
  /** Runs the wrapped command; a test hands in a stand-in. Default: Pi's own local shell. */
  run?: (wrapped: string, cwd: string, env: Record<string, string>, options: Run) => Promise<number | null>;
}

const OWN_DIRECTORY = (() => { const here = dirname(fileURLToPath(import.meta.url)); try { return realpathSync(here); } catch { return here; } })();
/** Whether Pi's `bash` is the one this extension registered: Pi records the registering extension's file. */
export function isOwnBash(tool: { name: string; sourceInfo?: { path?: string } } | undefined): boolean {
  return isOwnTool(tool, "bash");
}

/** Whether Pi's tool of that name is this extension's, by where it was registered from. */
export function isOwnTool(tool: { name: string; sourceInfo?: { path?: string } } | undefined, name: string): boolean {
  const path = tool?.name === name ? tool.sourceInfo?.path : undefined;
  if (!path) return false;
  try { return realpathSync(dirname(path)) === OWN_DIRECTORY; } catch { return dirname(path) === OWN_DIRECTORY; }
}

/** A session's start. */
export interface Start { cwd: string; sessionId?: string }

const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
/** Places, not values, that the rules take for secrets by their name: the sandbox mode sets or opens them itself. */
const NOT_SECRETS = ["OLDPWD", "SSH_AUTH_SOCK"];
/** By its full path: what a command finds first on its `PATH` is not what is meant. */
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** What is known of a command as it runs, for the log. */
interface Noted {
  started: number;
  /** Not set: the sandbox's switch is off, and there is nothing to say about it. */
  where?: CommandRun["where"];
  end?: CommandEnd;
  opened: string[];
  sites: Set<string>;
  blockedPaths: Set<string>;
  blockedSites: Set<string>;
  /** It runs without the network, as its session's tool set says. */
  offline?: true;
}

/** Where the package tells git's ssh to go through its proxy. */
export const SSH_ROUTE = ["GIT_SSH_COMMAND", "SRT_SSH_PROXY_COMMAND"];
/**
 * Where the package tells programs how to reach its proxy, and with what password: the sandbox lets a command reach that
 * proxy only, which answers nothing without the password, so a command without these has no network. A test holds this
 * list against what the package sets.
 */
export const PROXY_ROUTES = [
  ...["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "GRPC_PROXY", "FTP_PROXY", "RSYNC_PROXY"].flatMap((name) => [name, name.toLowerCase()]),
  "DOCKER_HTTP_PROXY", "DOCKER_HTTPS_PROXY", "CLOUDSDK_PROXY_TYPE", "CLOUDSDK_PROXY_ADDRESS", "CLOUDSDK_PROXY_PORT", "CLOUDSDK_PROXY_USERNAME", "CLOUDSDK_PROXY_PASSWORD",
];

/** The sessions of this process that use the package's sandbox, and the commands running in it. */
type Share = SandboxCoordinator<Noted>;

/** How a command that gave no exit code ended: `local.exec`'s own errors, and otherwise it did not get to run. */
const endOf = (error: unknown, signal: AbortSignal | undefined): CommandEnd => {
  const said = error instanceof Error ? error.message : "";
  return { end: said.startsWith("timeout:") ? "timed-out" : signal?.aborted || said === "aborted" ? "cancelled" : "not-started" };
};

/** The same operations, noting how each command ended. */
const noting = (operations: BashOperations, noted: Noted): BashOperations => ({
  ...operations,
  async exec(command, where, run) {
    try {
      const result = await operations.exec(command, where, run);
      noted.end = result.exitCode === null ? { end: "unknown" } : { end: "exited", code: result.exitCode };
      return result;
    } catch (error) { noted.end = endOf(error, run.signal); throw error; }
  },
});

/**
 * A command's time limit, which the time the user takes over a site question does not use up (the
 * command waits on the question, and Pi's limit, counted from the start, ended it while the user read the question).
 * Pi's own limit is not given; this one ends the command the same way, through the signal, and says so when it did.
 */
/** Why the sandbox did not start, for the screen: what its package says, in words of ours where it is the system's own text. */
const whyNot = (error: unknown): Told => told(error) ?? text.sandbox.notStarted;

function timeLimit(shared: Share, seconds: number | undefined, signal: AbortSignal | undefined) {
  const controller = new AbortController();
  const forward = () => controller.abort();
  const listening = onStop(signal, forward);
  let left = seconds === undefined ? undefined : seconds * 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = 0;
  let timedOut = false;
  const go = () => { if (left === undefined || timer || timedOut) return; started = Date.now(); timer = setTimeout(() => { timedOut = true; controller.abort(); }, left); };
  const pause = () => { if (!timer) return; clearTimeout(timer); timer = undefined; left = Math.max(0, left! - (Date.now() - started)); };
  const changed = () => (shared.asking > 0 ? pause() : go());
  shared.onAsking.add(changed);
  changed();
  return {
    signal: controller.signal, timedOut: () => timedOut,
    done: () => { pause(); shared.onAsking.delete(changed); listening(); },
  };
}

/**
 * macOS's own temporary folder of the user, where Apple's developer tools keep their cache whatever `TMPDIR` says;
 * nothing elsewhere or when it cannot be read. Read once: it does not change while Pi runs.
 */
let userTempRead: { value: string | undefined } | undefined;
function darwinUserTemp(): string | undefined {
  if (process.platform !== "darwin") return undefined;
  if (!userTempRead) {
    try {
      const value = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8", timeout: 2000 }).trim();
      userTempRead = { value: value.startsWith("/") ? value : undefined };
    } catch { userTempRead = { value: undefined }; }
  }
  return userTempRead.value;
}

export function createSandbox(options: SandboxOptions) {
  const store = options.settings ?? createSettingsStore(layoutOf(options.runtimeDir));
  let settings: SandboxSettings = { enabled: false };
  /** The session the sandbox was last started for: switching on starts it for that one. */
  let last: Start | undefined;
  /** Sites the user allowed for the session; those allowed while the commands run are the process's (the share). */
  const forSession = new Set<string>();
  /**
   * Answers to a question that hold for this session, never saved: `on`, the sandbox turned on, whatever the file says
   * until the switch is saved; `folders`, where no sandbox can run, the commands it would take over run unasked. A new
   * session, and /reload, which makes this anew, start without them.
   */
  /** `inPass`: whether commands run in it in You Shall Pass, chosen for this session only; unset, the file says. */
  const session: { on: boolean; folders: boolean; inPass?: boolean } = { on: false, folders: false };
  let backend: SandboxBackend | undefined;
  /** The commands and sessions of the package's sandbox this session last joined; `hold`, its place in it now. */
  let share: Share | undefined;
  let hold: Hold | undefined;
  /** Its start is done, and no later start or stop was asked for. */
  let ready = false;
  let failure: Told | undefined;
  let registered = false;
  /**
   * This session's starts and stops run one after the other. A start overtaken by a later start or a stop gives up, or
   * undoes what it set up, so the package's monitor never outlives Pi.
   */
  let latest = 0;
  let turn: Promise<void> = Promise.resolve();
  let started: Promise<void> = Promise.resolve();
  const inTurn = (step: () => Promise<void>) => { turn = turn.then(step).catch(() => undefined); return turn; };
  /** Where sandboxed commands keep temporary files: the system's own folder is read only in the sandbox. */
  const scratch = options.temporary ?? "/tmp";
  /**
   * Where commands of a read-only tool set keep temporary files: one folder for the process, as its sessions share a
   * sandbox and commands outlive a stop. It goes when the process exits.
   */
  const readOnlyFolder = () => {
    const folder = join(scratch, `pi-read-only-${process.pid}`);
    try { mkdirSync(folder, { recursive: true }); } catch { /* commands then have nowhere to write at all */ }
    removeAtEnd(folder);
    return folder;
  };
  /** The user said no: until their next message the sandbox takes nothing over, every call is asked about as usual. */
  let pausedAt: number | undefined;
  const paused = () => pausedAt === options.message();
  /**
   * What the gate decided about a call, for when it runs: one verdict per call, given once and used once, and only in
   * the run it was given in.
   * - `taken`: let through because it runs in the sandbox; it never runs outside it, whatever starts or stops later.
   * - `outside`: a push and the like allowed by a rule, the user or Approve for me; the sandbox's network only reads.
   * - `writes`: writes outside the sandbox's folders the user allowed; that call's sandbox lets them through.
   */
  /** `consented`: the user or Approve for me answered a question that said it runs outside, or the user listed the command. */
  type Verdict = { taken: true } | { outside: true; consented: boolean } | { writes: string[] };
  const verdicts = new Map<string, Verdict>();
  /** How the commands that ended went, by call id, until Pi's result takes them or the run ends. */
  const ended = new Map<string, { started: number; command: CommandRun }>();
  /** The first verdict holds: a call the sandbox took over is not let out by what is said about it later. */
  const give = (id: string, verdict: Verdict) => { if (!verdicts.has(id)) verdicts.set(id, verdict); };
  /**
   * Whether a call runs outside the sandbox once allowed: the model asked for it, the user listed its command
   * or it writes to a remote in a way this knows. Judged in full as without the sandbox.
   */
  /** Whether a call writes, as its command shows, where the sandbox never lets it: the protected configuration and the package's own list. */
  /** A file is opened with its folder; a folder too broad to trust keeps only the file open. */
  const folderOf = (path: string) => { try { if (statSync(path).isDirectory()) return path; } catch { /* not there yet */ } const folder = dirname(path); return tooBroad(folder, options.home) ? path : folder; };
  /** The package's deny wins, so a folder under a closed one cannot be opened alone: a call that needs it runs outside, also once it is allowed. */
  const underClosed = (path: string) => configFor(scratch, fresh().writable).closedInShared.some((folder) => folderOf(path).startsWith(`${folder}/`));
  const writesClosed = (paths: readonly PathFact[]) => paths.some((path) => path.access === "write" && (path.zone === "config" || neverOpened(path.resolved) || (!path.guessed && underClosed(path.resolved))));
  const goesOutside = (ownBash: boolean, command: string, asked = false, paths: readonly PathFact[] = []) => ownBash
    && ((live() && (asked || alwaysOutside(command, fresh().outside ?? []) || writesRemote(command) || writesClosed(paths))) || ((asked || alwaysOutside(command, fresh().outside ?? [])) && closesSecrets()));

  /**
   * The sandbox's part of the saved settings: none is no setting; saved settings that cannot be used are the
   * same, and `broken`. Nothing they once granted is kept when they can no longer be confirmed; the switch is this
   * session's, so a running sandbox stays on.
   */
  const LISTS = ["keep", "writable", "domains", "outside", "groups"] as const;
  const FLAGS = ["allSites", "sshAgent", "guided", "inPass"] as const;
  const parseSettings = (value: unknown): SandboxSettings => {
    const part = isRecord(value) ? value : {};
    const strings = (key: typeof LISTS[number]) => (Array.isArray(part[key]) ? (part[key] as unknown[]).filter((item): item is string => typeof item === "string") : []);
    return {
      enabled: part.enabled === true, ...Object.fromEntries(LISTS.map((key) => [key, strings(key)])),
      ...Object.fromEntries(FLAGS.map((key) => [key, part[key] === true])),
    } as SandboxSettings;
  };
  /** The saved settings as they are now, judged whole. */
  const readSettings = (): { read: SandboxSettings; broken: boolean } => {
    const now = store.read();
    return { read: now.health === "ok" ? parseSettings(now.document.sandbox) : { enabled: false }, broken: now.health !== "ok" };
  };
  /**
   * The settings as saved now: another session can change them at any time. They are small and read whole at
   * each decision, judged again only when the text changed, so judging a call stays synchronous. The switch is this
   * session's, as it was started or saved here.
   */
  let seen: Read | undefined;
  /** What is saved, as last read: what a page shows is compared with it when saved. */
  let held: Record<string, unknown> = {};
  let broken = false;
  const fresh = (): SandboxSettings => {
    const now = store.read();
    if (now !== seen) {
      seen = now;
      broken = now.health !== "ok";
      held = broken ? {} : now.document;
      settings = { ...(broken ? { enabled: false } : parseSettings(now.document.sandbox)), enabled: settings.enabled };
    }
    return settings;
  };
  /**
   * A folder of the user's as the sandbox will take it: `~` opened, then links followed before `..` as the default
   * mode resolves paths (`resolveAbsolute`), the way sandboxConfig hands it over. The breadth of a cache is judged on
   * this one, never on another reading of it (BF-1).
   */
  const asTaken = (path: string) => {
    const opened = path === "~" ? options.home : path.startsWith("~/") ? `${options.home}/${path.slice(2)}` : path;
    return resolveAbsolute(opened.startsWith("/") ? opened : `/${opened}`, environmentFor(options.home, options.home));
  };
  /** The sandbox's configuration for the rules now: paths resolved as the default mode resolves them. */
  const configFor = (directory: string, writable?: readonly string[]) => {
    const env = environmentFor(options.home, options.home);
    const userTemp = darwinUserTemp();
    const xcrun = userTemp ? xcrunCache(resolveAbsolute(userTemp, env)) : [];
    // A cache that is really the home folder, a folder around it or one with keys, written so by hand, is left out,
    // judged as the sandbox will take it.
    const extra = (writable ?? []).filter((path) => !tooBroad(asTaken(path), asTaken("~")));
    const { closedInShared, ...config } = sandboxConfig(options.rules(), { home: options.home, scratch: directory, writable: extra, resolve: (path) => resolveAbsolute(path, env), temporary: [tmpdir(), "/tmp"].map((path) => resolveAbsolute(path, env)), ...(userTemp ? { userTemp: resolveAbsolute(userTemp, env) } : {}) });
    // The groups of sites, the full list and the sites the user allowed always, from their own file. Whose they are for is `siteList`'s to say.
    const current = fresh();
    const sites = [...(current.groups ?? []).flatMap((group) => SITE_GROUPS[group]?.sites ?? []), ...(current.allSites ? RECOMMENDED_SITES : []), ...(current.domains ?? [])];
    config.network.allowedDomains = [...new Set([...config.network.allowedDomains, ...sites, ...(options.domains ?? [])])];
    // A read-only tool set: a folder of its own and nothing else, not /tmp, where a project can be; the network only if the set says so (`offline`).
    const limit = options.readOnly?.();
    if (limit) {
      config.filesystem.allowWrite = [{ path: resolveAbsolute(readOnlyFolder(), env), literal: true }, ...xcrun];
      // Literally, as the package spells them: `/tmp/claude` and its `/private` twin are both on its list.
      config.filesystem.denyWrite = [...config.filesystem.denyWrite, ...READ_ONLY_CLOSES.map((path) => ({ path: path.startsWith("~/") ? join(options.home, path.slice(2)) : path, literal: true as const }))];
    }
    // The SSH agent's socket, when the user opened it.
    const agent = environment().SSH_AUTH_SOCK;
    if (current.sshAgent && agent) (config.network as { allowUnixSockets?: string[] }).allowUnixSockets = [agent];
    return { config, closedInShared };
  };
  /** The protections of the rules now that the sandbox cannot hold. */
  const notHeld = () => untranslatable(options.rules(), options.home);
  const environment = () => options.environment?.() ?? process.env;
  /** What the package gets: the configuration, and the network layer. TLS is ended in the package, so every request is seen. */
  const packageConfig = (config: SandboxConfig) => ({
    // A write refused here is a site blocked while the commands run, for the log.
    ...config, network: { ...config.network, tlsTerminate: {}, filterRequest: createReadOnlyFilter((host) => { noteSite(share, host, "blockedSites"); return text.sandbox.readOnly(host); }), refuseOpaqueTunnels: true, requireHostMatch: true },
  });
  const noteSite = (shared: Share | undefined, host: string, list: "sites" | "blockedSites") => { for (const noted of shared?.noting.values() ?? []) noted[list].add(host.toLowerCase()); };
  /** Whether this session's sandbox is there: its start is done, and the set-up it joined lasts. */
  const live = () => ready && hold?.usable() === true;
  /** Leaves the package's sandbox: the owner takes it down, a guest only stops using it. */
  const leave = async () => {
    const was = hold;
    hold = undefined;
    await was?.leave();
  };
  /**
   * The sites and sockets of the running sandbox are the whole process's, not a command's: the owner hands them over
   * again when the file changed them, before a command runs. Unchanged, nothing is done.
   */
  let applied = "";
  /** Whether this session's tool set leaves commands without the network now. */
  const limitedOffline = () => options.readOnly?.()?.network === false;
  /**
   * Whether nothing of the process may reach a site now. The package has one list of sites and one question for the whole
   * process and does not say which command is asking, so they are closed only when every command running is without the
   * network; each of those is kept off it by itself (`OFFLINE`). With none running, this session's own set says.
   */
  const allOffline = (shared: Share | undefined) => {
    const running = [...(shared?.noting.values() ?? [])];
    return running.length ? running.every((noted) => noted.offline) : limitedOffline();
  };
  /** The process's configuration: `configFor`, with no sites while nothing may reach one. */
  const processConfig = () => {
    const { config } = configFor(scratch, fresh().writable);
    return allOffline(share) ? { ...config, network: { ...config.network, allowedDomains: [] } } : config;
  };
  const networkOf = (config: SandboxConfig) => JSON.stringify([config.network.allowedDomains, (config.network as { allowUnixSockets?: string[] }).allowUnixSockets ?? []]);
  const follow = (always = false) => {
    if (!hold?.owner || !hold.usable() || !backend?.updateConfig) return;
    const config = processConfig();
    if (!always && networkOf(config) === applied) return;
    try { backend.updateConfig(packageConfig(config)); applied = networkOf(config); } catch { /* the next command tries again */ }
  };

  const passing = () => options.rules().level === "pass";
  /** Whether commands run in it in You Shall Pass, as chosen for this session or saved. */
  const inPass = () => session.inPass ?? fresh().inPass === true;
  /** Whether commands run in it in You Shall Pass: set to, and it runs. What the pages and commands say is this too. */
  const usedInPass = () => inPass() && live();
  /** You Shall Pass runs commands as Pi does without this extension, unless the sandbox is used in it. */
  const bypassed = () => passing() && !usedInPass();
  /** Each profile tried once: a system without it, or Pi itself in a sandbox, then runs commands as usual. */
  const tried = new Map<string, Promise<boolean>>();
  let notClosed = false;
  const darwin = () => (options.platform ?? process.platform) === "darwin";
  /**
   * Whether a running sandbox would take this question over, as `takes` judges it: what a question may offer for the
   * session, and what the folders answered for the session allow where none runs.
   */
  // `held`: a sandbox runs the command, which keeps the network to reading and stops writes to protected configuration.
  const wouldTake = (decision: Decision, command: string, held: boolean) => (held || (!decision.facts.network && ![decision.reason, ...(decision.also ?? [])].includes("network-command")))
    && sandboxAllows(decision, options.rules().level, command, held)
    && !alwaysOutside(command, fresh().outside ?? []) && !writesClosed(decision.facts.paths) && !notHeld().length;
  /** Whether a command here runs with the secrets closed: on macOS, without the sandbox mode, not in You Shall Pass. */
  const closesSecrets = () => darwin() && !live() && !passing() && !notClosed;
  /**
   * The profile a command outside the sandbox mode's sandbox runs under on macOS: the secrets closed where `secrets`
   *, and the refused folders in every case, You Shall Pass and a run outside included. None when it closes nothing.
   */
  const closedProfile = async (cwd: string, secrets: boolean): Promise<string | undefined> => {
    if (!darwin() || notClosed) return undefined;
    const env = environmentFor(options.home, options.home);
    const resolve = (path: string) => resolveAbsolute(path, env);
    const logins = options.logins ?? STORED_LOGINS;
    const closing = secrets && closesSecrets();
    const programs = closing ? programsOnPath(Object.keys(logins), environment().PATH ?? "", { cwd: resolve(cwd), shared: [tmpdir(), "/tmp"].map(resolve) }) : {};
    const { profile, closes } = secretsProfile(options.rules(), { home: options.home, resolve, programs, logins, secrets: closing });
    // With the secrets closed, it runs under the profile even with nothing to close, as before: the variables are still taken away.
    if (!closing && !closes) return undefined;
    let works = tried.get(profile);
    if (!works) { works = new Promise((done) => { try { execFile(SANDBOX_EXEC, ["-p", profile, "/usr/bin/true"], { timeout: 5000 }, (error) => done(!error)); } catch { done(false); } }); tried.set(profile, works); }
    if (await works) return profile;
    if (!notClosed) { notClosed = true; options.onSecretsNotClosed?.(); }
    return undefined;
  };
  /** Pi's own bash, for commands that run outside the sandbox. */
  const piBash = (cwd: string, shell: Parameters<typeof createBashToolDefinition>[1]) => createBashToolDefinition(cwd, shell);

  /** Runs a command, and keeps what is known of how it went for the log, however it ended. */
  async function execute(id: string, params: unknown, signal: AbortSignal | undefined, onUpdate: unknown, context: { cwd?: string } | undefined) {
    const noted: Noted = { started: Date.now(), opened: [], sites: new Set(), blockedPaths: new Set(), blockedSites: new Set() };
    try { return await runCommand(id, params, signal, onUpdate, context, noted); }
    finally {
      if (noted.where) {
        ended.set(id, { started: noted.started, command: {
          where: noted.where, ...(noted.end ?? { end: "unknown" as const }),
          ...(noted.opened.length ? { opened: noted.opened } : {}), ...(noted.sites.size ? { sites: [...noted.sites] } : {}),
          ...(noted.blockedPaths.size ? { blockedPaths: [...noted.blockedPaths] } : {}), ...(noted.blockedSites.size ? { blockedSites: [...noted.blockedSites] } : {}),
        } });
      }
    }
  }

  async function runCommand(id: string, params: unknown, signal: AbortSignal | undefined, onUpdate: unknown, context: { cwd?: string } | undefined, noted: Noted) {
    const cwd = context?.cwd ?? process.cwd();
    const verdict = verdicts.get(id);
    verdicts.delete(id);
    const mine = verdict !== undefined && "taken" in verdict;
    const shell = options.shell?.() ?? {};
    // Pi's own bash does not know the parameter that asks for this.
    const { outsideSandbox: _asked, outsideReason: _why, ...given } = (params ?? {}) as Record<string, unknown>;
    /**
     * Under `profile` with `sandbox-exec`: the secrets closed with the variables that look like them taken away, or only
     * the refused folders closed. Told to the model when that may have stopped it.
     */
    const closedRun = (profile: string, secrets: boolean): BashOperations => {
      const local = createLocalBashOperations({ shellPath: shell.shellPath });
      return {
        async exec(command, where, run) {
          const env = secrets ? filterEnvironment({ ...environment(), ...run.env }, { cwd: where, keep: [...(fresh().keep ?? []), ...NOT_SECRETS], sureOnly: true }).env : run.env;
          let stopped = false;
          const result = await local.exec(`${SANDBOX_EXEC} -p ${quote(profile)} ${quote(getShellConfig(shell.shellPath).shell)} -c ${quote(command)}`, where, {
            ...run, env, onData: (data) => { stopped ||= /operation not permitted/i.test(data.toString()); run.onData(data); },
          });
          // Only a command that failed: one that succeeded was not stopped, whatever its output says.
          if (stopped && result.exitCode !== 0) run.onData(Buffer.from(secrets ? toModel.secretsStopped : toModel.refusedStopped));
          return result;
        },
      };
    };
    // A run outside that someone agreed to runs as it is: a program that starts its own sandbox cannot start inside another.
    const consented = alwaysOutside(String(given.command ?? ""), fresh().outside ?? []) || (verdict !== undefined && "outside" in verdict && verdict.consented);
    /**
     * As Pi's own bash runs it. Without consent (You Shall Pass, an allow by a rule) the refused folders stay closed on
     * macOS. With the switch on, the log says that it ran outside, and how it ended.
     */
    const outside = async () => {
      const profile = consented ? undefined : await closedProfile(cwd, false);
      if (!settings.enabled && !profile) return piBash(cwd, shell).execute(id, given as never, signal, onUpdate as never, context as never);
      const operations = profile ? closedRun(profile, false) : createLocalBashOperations({ shellPath: shell.shellPath });
      if (settings.enabled) noted.where = "outside";
      return piBash(cwd, { ...shell, operations: settings.enabled ? noting(operations, noted) : operations }).execute(id, given as never, signal, onUpdate as never, context as never);
    };
    // In a read-only tool set nothing runs outside while the sandbox can hold it, whatever was asked for.
    const limit = options.readOnly?.();
    // You Shall Pass runs commands as Pi does without this extension; the sandbox's switch stays as the user set it.
    if ((verdict !== undefined && "outside" in verdict || bypassed()) && !(limit && live())) return outside();
    if (!live() || !backend || !share) {
      if (mine) { noted.where = "inside"; noted.end = { end: "not-started" }; throw new Error(text.sandbox.notRun(failure ?? text.sandbox.gone)); }
      // Without the sandbox: with the secrets closed, unless the model asked or the user listed the command.
      if (_asked === true || alwaysOutside(String(given.command ?? ""), fresh().outside ?? [])) return outside();
      const profile = await closedProfile(cwd, true);
      if (!profile) return outside();
      noted.where = "secrets-closed";
      return createBashToolDefinition(cwd, { ...shell, operations: noting(closedRun(profile, true), noted) }).execute(id, given as never, signal, onUpdate as never, context as never);
    }
    noted.where = "inside";
    const sandbox = backend;
    const shared = share;
    // Fixed when the call starts, so that a later session does not take it over.
    const current = fresh();
    const at = { directory: limit ? readOnlyFolder() : scratch, keep: current.keep, writable: current.writable, sshAgent: current.sshAgent === true, allowed: !limit && verdict !== undefined && "writes" in verdict ? verdict.writes : undefined };
    const local = createLocalBashOperations({ shellPath: shell.shellPath });
    const operations: BashOperations = {
      async exec(command, where, run) {
        const commandId = randomBytes(16).toString("base64url");
        if (limit && !limit.network) noted.offline = true;
        shared.commandStarted(commandId, command, noted);
        noteKeepers().set(commandId, (note) => options.keepNote?.(id, note));
        const reported = () => sandbox.getSandboxViolationStore().getViolationsForCommand(commandId).map((item) => item.line ?? "").filter((line) => line && !notAboutTheCommand(line));
        try {
          // pip checks certificates through a macOS service the sandbox keeps closed; with its own bundle it works (8.7). The user's own setting wins.
          // With the SSH agent opened, ssh is told where its socket is.
          const keep = [...(at.keep ?? []), ...(at.sshAgent ? ["SSH_AUTH_SOCK"] : [])];
          const { env, removed } = filterEnvironment({ PIP_USE_DEPRECATED: "legacy-certs", ...environment(), ...run.env }, { cwd: where, keep });
          const { config, closedInShared } = configFor(at.directory, at.writable);
          // What the user allowed this call to write, resolved as the default mode resolves it.
          const resolvedEnv = environmentFor(options.home, options.home);
          // A file is opened with its folder, for this call: many programs write beside a file and rename (sed -i).
          // A path that is still a link is one being removed: the question was about the link, so its folder opens, not where it leads.
          const isLink = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
          const aroundLink = (path: string) => { const folder = dirname(path); return tooBroad(folder, options.home) ? path : folder; };
          const opened = (at.allowed ?? []).map((path): Literal => ({ path: isLink(path) ? aroundLink(path) : folderOf(resolveAbsolute(path, resolvedEnv)), literal: true }));
          noted.opened = opened.map((entry) => entry.path);
          // A folder opened for this call keeps its hooks and the like closed, as any folder commands may change.
          // /tmp itself, opened for one removal, stays a temporary folder.
          const sharedTemporary = [tmpdir(), "/tmp"].map((path) => resolveAbsolute(path, resolvedEnv));
          const guarded = opened.flatMap((entry) => protectionsUnder(options.rules(), entry.path, sharedTemporary.includes(entry.path), at.directory.startsWith(`${entry.path}/`)));
          // A project inside /tmp is the user's: its .pi and hooks stay closed, though /tmp itself has its top level only.
          const here = resolveAbsolute(where, resolvedEnv);
          if (sharedTemporary.some((folder) => here.startsWith(`${folder}/`))) guarded.push(...protectionsUnder(options.rules(), here, false));
          // The package lets a deny win: a read-only folder in /tmp that the user opened for this call gives way.
          const reopened = (path: string) => closedInShared.includes(path) && opened.some((entry) => entry.path === path);
          const filesystem = { ...config.filesystem, allowWrite: [...config.filesystem.allowWrite, ...opened], denyWrite: [...config.filesystem.denyWrite.filter((entry) => typeof entry === "string" || !reopened(entry.path)), ...guarded] };
          // Withheld inside the sandbox as well: the package builds some values from the host's own.
          const custom: Custom = { filesystem, credentials: { envVars: removed.map((name) => ({ name, mode: "deny" as const })) } };
          // The shell set in Pi runs the command inside the sandbox too, not only the wrapper.
          // The system's temporary folder is read only here: TMPDIR is /tmp, which commands may change. zsh
          // makes a here-document's file from TMPPREFIX, not TMPDIR: it goes there too.
          // The package sends git's ssh through its proxy, which asks about the site and then refuses the tunnel,
          // because the network here reads only. Without that route, git over ssh fails at once, as ssh does,
          // instead of asking a question that no answer can help. The package sets these after any variable it removes.
          shared.follow();
          const wrapped = await sandbox.wrapWithSandbox(`export TMPDIR=${quote(at.directory)} TMPPREFIX=${quote(`${at.directory}/zsh`)}; unset ${[...SSH_ROUTE, ...(noted.offline ? PROXY_ROUTES : [])].join(" ")}; ${command}`, shell.shellPath, custom, run.signal, { commandId, commandText: command });
          // Pi's own local shell runs it: background processes, pipes and timeouts behave as in Pi's bash.
          // Its time limit is kept here, so that a site question it waits on does not use it up.
          const limit = timeLimit(shared, run.timeout, run.signal);
          let stopped = false;
          const limited: Run = { onData: (data) => { stopped ||= /Operation not permitted/.test(data.toString()); run.onData(data); }, signal: limit.signal };
          const exitCode = await (options.run ? options.run(wrapped, where, env, limited) : local.exec(wrapped, where, { ...limited, env }).then((result) => result.exitCode))
            .finally(() => limit.done()).catch((error: unknown) => { throw limit.timedOut() ? new Error(`timeout:${run.timeout}`) : error; });
          if (limit.timedOut()) throw new Error(`timeout:${run.timeout}`);
          // The monitor reports asynchronously, later on a busy machine: a command that failed, or printed that it was stopped
          // and went on, is given longer, and what it reports ends the wait.
          const until = Date.now() + (stopped ? 1500 : exitCode === 0 ? 50 : 300);
          let lines = reported();
          while (!lines.length && Date.now() < until) { await new Promise((done) => setTimeout(done, 25)); lines = reported(); }
          if (lines.length) run.onData(Buffer.from(`\n<sandbox_violations>\n${lines.join("\n")}\n</sandbox_violations>\n`));
          return { exitCode };
        } finally {
          // Also of a command that timed out or was stopped: what was reported until then. Later reports are not seen.
          try {
            for (const line of reported()) {
              const blocked = blockedBy(line);
              if (blocked && "path" in blocked) noted.blockedPaths.add(blocked.path);
              else if (blocked) noted.blockedSites.add(blocked.site.toLowerCase());
            }
          } catch { /* a log's detail is not worth a command's result */ }
          noteKeepers().delete(commandId);
          shared.commandEnded(commandId);
        }
      },
    };
    return createBashToolDefinition(cwd, { ...shell, operations: noting(operations, noted) }).execute(id, given as never, signal, onUpdate as never, context as never);
  }

  /**
   * A site no rule lists: asked about while the command waits. An allow returned here lets this connection
   * through (8.7); a no is refused with the reason in the record the model reads.
   */
  async function site(host: string, from: SandboxBackend): Promise<true | { allow: false; reason: string } | false> {
    const answer = await siteAnswer(host, from);
    noteSite(coordinatorOf(from), host, answer === true ? "sites" : "blockedSites");
    return answer;
  }

  async function siteAnswer(host: string, from: SandboxBackend): Promise<true | { allow: false; reason: string } | false> {
    const key = host.toLowerCase();
    const shared: Share = coordinatorOf(from);
    if (allOffline(shared)) return from.askCallbackDenyReason ? { allow: false, reason: toModel.readOnlySiteRefused } : false;
    if (shared.whileRunning.has(key) || forSession.has(key)) return true;
    // Allowed always is what is saved now: another session can remove a site at any time.
    if (readSettings().read.domains?.includes(key)) return true;
    const refuse = (reason: string) => (from.askCallbackDenyReason ? { allow: false as const, reason } : false);
    // You Shall Pass asks nothing: the model is told how to reach the site outside the sandbox.
    if (passing()) return refuse(text.sandbox.passNotListed(host));
    // While the user is asked, the commands' time limits stop.
    const asking = (by: number) => { shared.asking += by; for (const told of shared.onAsking) told(); };
    asking(1);
    const answer = options.askSite ? await options.askSite(host, shared.anyRunning ? shared.commandsDone.signal : undefined, () => [...shared.commands].map(([id, command]) => ({ command, keep: noteKeepers().get(id) }))).catch(() => "unasked" as const).finally(() => asking(-1)) : (asking(-1), "unasked");
    if (answer === "once") shared.whileRunning.add(key);
    else if (answer === "session") forSession.add(key);
    else if (answer === "always") {
      // Added to the file as it is now, not to this session's copy of it, which can hold a removed site.
      // Not saved: it holds for the session all the same, and the user is told.
      if (saveSettings({ add: { domains: [key] } }) !== "saved") { forSession.add(key); options.onSaveFailed?.(); }
    }
    else return refuse(answer === "unasked" ? text.sandbox.notListed(host) : text.site.refused(host));
    return true;
  }

  /**
   * Saves an edit at once, to what is saved then, as Pi writes its settings; what this session follows
   * changes with it. `since`: the settings as the page that chose it showed them. They are read again first, and when one
   * of the places written holds anything else by then, nothing is done. Saved settings that cannot be used are
   * not written over.
   */
  function saveSettings(edit: SandboxEdit, since?: SandboxSeen): Saved {
    fresh();
    const writes = writesOfEdit(edit);
    if (since && !holdsAsSeen(since.document, writes)(held)) return "changed";
    try {
      // Under the lock every Pi uses, to what is saved then: another window's save meanwhile is kept, a site it took
      // back stays taken back. Busy, nothing is saved.
      const after = store.commit(writes);
      // What is saved now, also what another session changed meanwhile: a site it took back stays taken back (BF-3).
      // The switch is this session's: only saving it changes it here.
      settings = { ...parseSettings(after.sandbox), enabled: edit.enabled ?? settings.enabled };
      held = after;
      return "saved";
    } catch { return "not-saved"; }
  }

  /** Puts this bash in the place of Pi's, once; until the sandbox is up, it runs commands as Pi's own does. */
  function register(cwd: string): void {
    if (registered) return;
    const pi = createBashToolDefinition(cwd, options.shell?.() ?? {});
    const parameters = pi.parameters as { properties?: Record<string, unknown> };
    // One more parameter, with which the model asks to run a command outside the sandbox.
    options.register({ ...pi, parameters: { ...parameters, properties: { ...parameters.properties, outsideSandbox: { type: "boolean", description: toModel.outsideSandbox }, outsideReason: { type: "string", description: toModel.outsideReason } } }, execute });
    registered = true;
  }

  async function begin(start: Start, mine: number): Promise<void> {
    const { read } = readSettings();
    if (mine !== latest) return;
    // Turned on for this session by an answer: on, whatever the file says.
    settings = session.on ? { ...read, enabled: true } : read; failure = undefined;
    seen = undefined;
    fresh();
    // Switched off for this session: what an earlier session started stops.
    if (!settings.enabled) { await leave(); return; }
    if ((options.platform ?? process.platform) !== "darwin") { failure = text.sandbox.onlyMacReason; await leave(); return; }
    register(start.cwd);
    try {
      backend ??= await (options.load ?? (async () => (await import("@anthropic-ai/sandbox-runtime")).SandboxManager as unknown as SandboxBackend))();
      const loaded = backend;
      await leave();
      const shared: Share = coordinatorOf(loaded);
      share = shared;
      // Reads go through, writes do not; a tunnel it cannot look into, and a Host header naming another site, are refused.
      // A site no list has is asked about by this session, the owner.
      const setUp = async (): Promise<Told | undefined> => {
        try {
          const initial = processConfig();
          applied = networkOf(initial);
          await loaded.initialize(packageConfig(initial), (target) => site(target.host, loaded), true);
          return undefined;
        } catch (error) { return whyNot(error); }
      };
      // A take-down in progress, by this session or another, ends first (BF-4).
      for (;;) {
        if (mine !== latest) return;
        hold = shared.join(setUp, () => follow());
        if (hold) break;
        await shared.settled();
      }
      // A guest waits for the owner's set-up, and does not take over one that failed (BF-4).
      const failed = await hold.up;
      if (failed) { failure = failed; hold = undefined; return; }
      // Overtaken while it started: undo it.
      if (mine !== latest) { await leave(); return; }
      ready = true;
    } catch (error) {
      failure = whyNot(error);
    }
  }

  /** Reads the switch, and with it on, puts the sandbox in place for this session once `after` (the rules) is done. Never throws. */
  function start(start: Start, after?: Promise<unknown>): Promise<void> {
    const mine = ++latest;
    ready = false;
    // Sites allowed for a session end with it; /reload keeps the session, and so them. So do the session's answers.
    if (last && last.sessionId !== start.sessionId) { forSession.clear(); session.on = false; session.folders = false; delete session.inPass; }
    last = start;
    started = inTurn(async () => {
      await after?.catch(() => undefined);
      if (mine === latest) await begin(start, mine);
    });
    return started;
  }

  /** Closes the sandbox; `drain`: after the commands running in it, which finish there. */
  function stop(drain = false): Promise<void> {
    ++latest;
    ready = false;
    // Turning off, the owner stops the guests taking new calls over at once; what runs finishes in the sandbox.
    hold?.closeSoon();
    return inTurn(async () => {
      if (drain) await share?.idle();
      await leave();
    });
  }

  const api = {
    start,
    /**
     * At the very start of session_start, before anything waits: this bash takes the place of Pi's, whatever the switch
     * says, so that turning the sandbox on takes over at once (pi-sandbox, pi-permission-modes and others replace
     * Pi's bash at load as well). Pi awaits session_start before its first request and copies its tools
     * when it prepares it; a session prompted at once (a subagent, `pi -p`) runs its first reply with this one (measured).
     */
    preload(cwd: string): void {
      register(cwd);
    },
    /** For the gate: the sandbox takes this question over. Marks the call, which then never runs outside it. */
    takes(decision: Decision, id: string, ownBash: boolean, command = "", asked = false): boolean {
      if (!live() || paused() || !ownBash) return false;
      if (options.readOnly?.()) {
        if (!readOnlyHolds(decision)) return false;
      } else {
        if (!sandboxAllows(decision, options.rules().level, command, true)) return false;
        // To run outside, it is judged as without the sandbox.
        if (asked || alwaysOutside(command, fresh().outside ?? []) || writesClosed(decision.facts.paths)) return false;
      }
      // A protection the sandbox cannot hold (a pattern of the user's own): the usual questions come instead.
      if (notHeld().length) return false;
      give(id, { taken: true });
      return true;
    },
    /**
     * For a question: what it may offer for the rest of the session in place of a rule. With the switch off, a
     * question the sandbox would take over offers to turn it on; where no sandbox can run, to allow such commands. Must
     * answer at once.
     */
    offer(decision: Decision, ownBash: boolean, command = "", asked = false): SessionOffer | undefined {
      // On macOS with the switch on, the sandbox is starting, paused or failed: its own line says so.
      // A question that can only be answered once offers nothing more.
      if (decision.once || !ownBash || asked || passing() || options.readOnly?.() || (darwin() && settings.enabled) || session.folders) return undefined;
      // Without a sandbox, a command known to use the network is not among them: nothing would keep it to reading.
      return wouldTake(decision, command, darwin()) ? (darwin() ? "sandbox" : "folders") : undefined;
    },
    /**
     * The user chose what `offer` offered. `sandbox`: turned on for this session, not saved, and this call runs in it;
     * `false` when it cannot (it did not start, or cannot hold this call), and the call does not run elsewhere.
     */
    async forSessionChosen(choice: SessionOffer, decision: Decision, id: string, ownBash: boolean, command = "", asked = false): Promise<boolean> {
      if (choice === "folders") { session.folders = true; return true; }
      if (!session.on) {
        session.on = true;
        settings = { ...settings, enabled: true };
        if (last) await start(last);
      } else await started;
      return api.takes(decision, id, ownBash, command, asked);
    },
    /** Where no sandbox runs: whether the user allowed this call for the session, by answering `folders`. Must answer at once. */
    folders(decision: Decision, ownBash: boolean, command = "", asked = false): boolean {
      if (!session.folders || live() || !ownBash || asked || options.readOnly?.()) return false;
      return wouldTake(decision, command, false);
    },
    /** Why a call chosen to run in the sandbox for the session cannot run in it, for the model. */
    whyNotRun(): Told {
      if (live() && paused()) return text.sandbox.pausedReason;
      if (live() && notHeld().length) return text.sandbox.heldReason(notHeld());
      return live() ? text.sandbox.cannotHold : failure ?? text.sandbox.gone;
    },
    /** Forgetting what was allowed for this session: the commands and sites allowed ask again, and a sandbox turned on goes as the file says. */
    async forget(): Promise<void> {
      session.folders = false;
      delete session.inPass;
      forSession.clear();
      if (!session.on) return;
      session.on = false;
      settings = { ...settings, enabled: readSettings().read.enabled };
      if (last) await (settings.enabled ? start(last) : stop(true));
    },
    /** For the gate: a call it allowed, by a rule, the user or Approve for me. A push and the like then runs outside the sandbox. */
    approve(id: string, ownBash: boolean, command: string, asked = false, paths: readonly PathFact[] = [], told: boolean | undefined): void {
      // You Shall Pass allows every call without a question, so no write and no run outside was agreed to: only the
      // model's request and the user's list of commands that run outside take a command out of the sandbox.
      if (passing()) {
        const listed = alwaysOutside(command, fresh().outside ?? []);
        if (asked || listed) give(id, { outside: true, consented: listed });
        return;
      }
      // Rules and lists may have changed while a question was open: a call stays where the question said it would run.
      // `undefined`: no question was shown, so it is worked out now.
      if (told === undefined ? goesOutside(ownBash, command, asked, paths) : told && ownBash && (live() || closesSecrets())) { give(id, { outside: true, consented: told === true || alwaysOutside(command, fresh().outside ?? []) }); return; }
      // The writes the question was about, outside the sandbox's folders: opened for this call. What is protected,
      // refused or a secret is not among them, nor a word only guessed to be a path.
      const writes = paths.filter((path) => path.access === "write" && (path.zone === "outside" || path.zone === "readonly") && !path.guessed).map((path) => path.resolved);
      if (live() && ownBash && writes.length) give(id, { writes });
    },
    /** The run is over: a verdict for a call that never ran, one another extension blocked after this one, goes. */
    runEnded(): void { verdicts.clear(); ended.clear(); },
    /** What is known of how this call's command went, once, for the log. Nothing for a command run with the switch off. */
    ran(id: string): { started: number; command: CommandRun } | undefined {
      const known = ended.get(id);
      ended.delete(id);
      return known;
    },
    /** Whether the question about this call says that, once allowed, it runs outside the sandbox. */
    goesOutside,
    /** Whether this extension's bash, once allowed and not said to run outside, runs the call in the sandbox. */
    holds: (ownBash: boolean) => live() && ownBash && !bypassed(),
    /** Until the user's next message. */
    pause(): void { pausedAt = options.message(); },
    state: () => ({ enabled: settings.enabled, forSession: session.on, inPass: inPass(), inPassForSession: session.inPass !== undefined, usedInPass: usedInPass(), folders: session.folders, broken: (fresh(), broken), ready: live(), failure, paused: paused(), available: (options.platform ?? process.platform) === "darwin", untranslatable: live() ? notHeld() : [] }),
    // The page shows what the file holds now, including what another session changed.
    settings: () => fresh(),
    /** What sandboxed commands can change and reach, for the model; nothing while it is not running. */
    boundary(): { writable: string[]; domains: string[] } | undefined {
      const limit = options.readOnly?.();
      if (!live() || (bypassed() && !limit)) return undefined;
      const { config } = configFor(scratch, fresh().writable);
      const path = (entry: string | { path: string }) => (typeof entry === "string" ? entry : entry.path);
      return { writable: config.filesystem.allowWrite.map(path), domains: limit && !limit.network ? [] : [...new Set([...config.network.allowedDomains, ...forSession, ...(options.domains ?? [])])] };
    },
    /** Whether commands here run with the secrets closed, for the model. */
    closesSecrets,
    switchedOn: () => settings.enabled,
    /** Whether commands run outside it because the permission mode is You Shall Pass, which is set not to use it. */
    passing: () => passing() && !inPass(),
    /**
     * Whether commands run in it in You Shall Pass: `session`, for this session only; otherwise saved, which ends a
     * choice for this session.
     */
    async passInSandbox(on: boolean, sessionOnly: boolean): Promise<Saved> {
      if (sessionOnly) { session.inPass = on; return "saved"; }
      return api.update({ inPass: on });
    },
    /**
     * Saves a change to the user's sandbox file and applies it at once: what a command may write is worked out for each
     * command; the sites and sockets are handed to the running sandbox, whose commands keep going.
     */
    async update(edit: SandboxEdit, since?: SandboxSeen): Promise<Saved> {
      const saved = saveSettings(edit, since);
      if (saved === "changed") return saved;
      // A site allowed always that is removed is asked about again, this session too, saved or not.
      for (const domain of edit.remove?.domains ?? []) forSession.delete(domain);
      // A choice saved ends one for this session; one that could not be saved holds for this session.
      if (edit.inPass !== undefined) { if (saved === "saved") delete session.inPass; else session.inPass = edit.inPass; }
      if (saved !== "saved") return saved;
      // Only the owner changes the package's sandbox; a guest's change is in the file for the owner's next one.
      if (live()) follow(true);
      return "saved";
    },
    /** The settings as this window reads them now, for a page to show and to save from. */
    seen: (): SandboxSeen => { fresh(); return { document: structuredClone(held) }; },
    home: options.home,
    /** A folder typed on the page as the sandbox will take it (BF-1). */
    resolve: asTaken,
    /** The caches the guide may offer: those that exist here, as the user writes them. */
    caches: () => CACHES.filter((path) => existsSync(join(options.home, path.slice(2)))),
    /** The groups of sites the project's files suggest. */
    groups: (): string[] => { try { return groupsFor(readdirSync(options.projectRoot?.() ?? last?.cwd ?? options.home)); } catch { return []; } },
    /** The names of the variables that look like passwords or keys, which sandboxed commands do not see unless let in (8.6). */
    // Not listed: the working folders, TMPDIR (the sandbox sets its own) and the SSH agent's socket (it has its own row).
    // Only a value merely random-looking is kept out without being asked about (see `secretKind`).
    secretNames: (): string[] => { const env = environment(); return filterEnvironment(env, { cwd: "" }).removed.filter((name) => !["PWD", "OLDPWD", "TMPDIR", "SSH_AUTH_SOCK"].includes(name) && secretKind(name, env[name] ?? "", true) !== "random").sort(); },
    /** What the guide got before it was stopped: kept for this Pi, not saved. */
    guideAnswers: {} as GuideAnswers,
    /** Saves the switch and applies it at once: on starts the sandbox for this session, off closes it after the running commands. */
    async save(enabled: boolean, since?: SandboxSeen): Promise<boolean | "changed"> {
      const saved = saveSettings({ enabled }, since);
      if (saved === "changed") return saved;
      if (saved !== "saved") return false;
      // The saved switch takes the place of the session's answer.
      session.on = false;
      if (enabled && last) await start(last);
      else if (!enabled) await stop(true);
      return true;
    },
    stop: (): Promise<void> => stop(),
    /** Resolves when the latest start has finished, ready or failed: for tests, and for nothing on the way of a call. */
    whenStarted: (): Promise<void> => started,
  };
  return api;
}

export type Sandbox = ReturnType<typeof createSandbox>;
