/**
 * The permission extension's entry: wires Pi's events to the gate and registers `/permissions`.
 * The factory reads no file; rules load when a session starts.
 */
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join, resolve as absolute } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createEditToolDefinition, createFindToolDefinition, createGrepToolDefinition, createLsToolDefinition, createReadToolDefinition, createWriteToolDefinition,
  getAgentDir, getPackageDir, VERSION, type ExtensionAPI, type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import { createAssignableCounts } from "../../src/permissions/assignable-counts.ts";
import { createAuditLog } from "../../src/permissions/audit-log.ts";
import { createCatalog, schemaHash } from "../../src/permissions/catalog.ts";
import { commitOf } from "../../src/permissions/commit.ts";
import { isPlain, isWhole, says } from "../../src/permissions/diagnostics/plain.ts";
import { zoneOf } from "../../src/permissions/evaluate/paths.ts";
import type { Environment } from "../../src/permissions/evaluate/types.ts";
import { piPackage, skillReads } from "../../src/permissions/rules/directories.ts";
import { createRulesStore, findProjectRoot } from "../../src/permissions/rules/store.ts";
import { createDiagnosticsState } from "../../src/permissions/storage/diagnostics.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { createSettingsStore, type Notice } from "../../src/permissions/storage/settings.ts";
import { registerApprovalTool } from "./approval-tool.ts";
import { completions } from "./command-completions.ts";
import { statusText, text } from "./copy.ts";
import { noteRenderer } from "../shared/note-view.ts";
import { DELEGATE_FLAG } from "./delegate-copy.ts";
import { fromHome } from "../shared/paths.ts";
import { environmentFor } from "./environment.ts";
import { createMessages } from "./messages.ts";
import type { ClassifierRegistry, Decided, Spent } from "./delegate.ts";
import { createGate, preloadEvaluate, type AskRequest, type GateContext, type Place, type Responder } from "./gate.ts";
import type { Asking } from "./question.ts";
import type { Came, Diagnostics, DiagnosticsOptions } from "./diagnostics.ts";
import type { Guide } from "./guide.ts";
import { createHabits } from "./habits.ts";
import { hideValues } from "./hidden.ts";
import type { Investigations } from "./investigate.ts";
import { listenForFooter } from "./footer-hello.ts";
import { NOTE_MESSAGE, STATUS_KEY, STATUS_KEYS } from "./manifest.ts";
import { APPROVAL_TOOL, callNamed, toModel } from "./model-copy.ts";
import type { SharedNote } from "../../src/permissions/sandbox/coordinator.ts";
import type { DiagnosticsControl } from "./pages/diagnostics.ts";
import type { PageContext } from "./pages/main.ts";
import { createSandbox, isOwnBash, type SandboxOptions } from "./sandbox.ts";
import type { Running } from "./sites.ts";
import { openFolder } from "../shared/browser.ts";
import { capability, lend, LOADOUT_TOOL, type ToolCallEvent } from "../shared/capabilities.ts";
import { packageFolder } from "../shared/folder.ts";
import { registerCommand } from "../shared/command.ts";
import { ownDialogs } from "../shared/own-dialogs.ts";
import { hold } from "../shared/screen.ts";
import { watchTyping } from "../shared/typing.ts";
import { searchOnly } from "./search-only.ts";
import { givePath } from "./native-path.ts";
import { requireInSubagents } from "../shared/subagents.ts";
import { table } from "../../src/permissions/evaluate/table.ts";
import { sessionRun, type DelegateStep, type Run } from "./witness.ts";

/**
 * What this extension says on Pi's event bus, for any other extension to hear (a notifier's adapter does): a question
 * shown to the user, with what it is about (`gate-log.ts` `asked`), and its own dialogs (`own-dialogs.ts`). It knows no
 * listener.
 */
const SOURCE = "permissions";
const EVENTS = { question: `${SOURCE}:question` } as const;

export interface PermissionsOptions {
  /** The folder that holds this extension's own (`permissions/`). Default: `<agent dir>/pi-lot-pack`. */
  runtimeDir?: string;
  /** Pi's own folder. Default: the one Pi says, which reads `PI_CODING_AGENT_DIR` first. */
  piFolder?: string;
  home?: string;
  /** Where programs keep temporary files. Default: the system's, and `/tmp`. */
  temporary?: readonly string[];
  environment?: (cwd: string) => Environment;
  /** The temporary folders shared with other programs. Default: `/tmp` to change, the system's to read. */
  shared?: { change: readonly string[]; read: readonly string[] };
  /** Who answers questions, in order. Default: the person at the keyboard. */
  responders?: readonly Responder[];
  /** How long Approve for me may take before the waiting box shows. Default: `THINKING_DELAY`; tests set it shorter. */
  thinkingDelay?: number;
  /** The time limit of a look at what Pi's grep would read. Default: `SEARCH_LIMITS.ms`; tests set 0, no limit. */
  searchMs?: number;
  /** The package's own folder, whose commit the log names. Default: where this file is. */
  packageRoot?: string;
  /** Stand-ins for the sandbox trial's package, platform and process, for tests. */
  sandbox?: Pick<SandboxOptions, "load" | "platform" | "temporary" | "run" | "domains" | "environment">;
  /** Stand-ins for permission diagnostics' chance and writing, for tests. */
  diagnostics?: Pick<DiagnosticsOptions, "random" | "writer"> & { openFolder?: typeof openFolder };
}

export function createPermissions(pi: ExtensionAPI, options: PermissionsOptions = {}) {
  const home = options.home ?? homedir();
  const runtimeDir = options.runtimeDir ?? packageFolder();
  const layout = layoutOf(runtimeDir);
  // At load: Pi draws the messages of a resumed session before it starts.
  pi.registerMessageRenderer?.(NOTE_MESSAGE, noteRenderer(text.entry.noteTitle));
  // The saved settings, one document for the rules and the sandbox. What happened to the copy is told once.
  const settings = createSettingsStore(layout, (notice: Notice) => current?.ui?.notify(notice.kind === "restored" ? text.settings.restored(fromHome(layout.copy, home), fromHome(notice.aside, home)) : text.settings.copyNotUpdated(fromHome(layout.copy, home)), "warning"));
  // /tmp is read and change, the system's temporary folder read only, both shared with other programs.
  const rules = createRulesStore({ runtimeDir, home, settings, shared: options.shared ?? { change: ["/tmp"], read: [options.temporary?.[0] ?? tmpdir()] },
    pi: { folder: absolute(options.piFolder ?? getAgentDir()), package: () => piPackage(getPackageDir()) } });
  const log = createAuditLog({ directory: layout.logs });
  const footer = listenForFooter(pi);
  /**
   * The commit this process loaded, read when the first session starts, not in the factory. Read once: `pi update`
   * changes the files, not what is running.
   */
  let loadedCommit: Promise<string | undefined> | undefined;
  const commit = () => (loadedCommit ??= commitOf(options.packageRoot ?? fileURLToPath(new URL("../../", import.meta.url))));
  // Pi's own file tools, for telling a tool put in their place with exactly their parameters. Made when first asked.
  const NATIVE: Record<string, (cwd: string) => { parameters?: unknown }> = table({
    read: createReadToolDefinition, write: createWriteToolDefinition, edit: createEditToolDefinition, ls: createLsToolDefinition, grep: createGrepToolDefinition, find: createFindToolDefinition,
  });
  const natives = new Map<string, string | undefined>();
  const nativeSchema = (name: string) => {
    if (!natives.has(name)) { try { natives.set(name, NATIVE[name] ? schemaHash(NATIVE[name](process.cwd()).parameters) : undefined); } catch { natives.set(name, undefined); } }
    return natives.get(name);
  };
  const catalog = createCatalog(() => pi.getAllTools(), nativeSchema, isOwnBash);
  // A site not on the sandbox's list is asked about while the command waits, in line with the other questions.
  let sitesLoaded: Promise<ReturnType<typeof import("./sites.ts").createSiteQuestions>> | undefined;
  const sites = {
    ask: async (host: string, signal?: AbortSignal, commands?: () => readonly Running[]) => {
      const loadedSites = await (sitesLoaded ??= import("./sites.ts").then(({ createSiteQuestions }) => createSiteQuestions({
        context: () => current, inTurn: (ask) => gate.inTurn(ask),
        mayAsk: () => rules.current().rules.level !== "strict" && !sandbox.state().paused,
        record: (entry) => log.record({ time: new Date().toISOString(), session: current?.sessionManager.getSessionId(), project: loaded?.project, tool: "bash", decision: "ask", reason: "sandbox-site", ...entry }),
        onDenied: () => pauseSandbox(),
        asking: (host) => pi.events.emit(EVENTS.question, { v: 1, kind: "site", host }),
        own: (context) => ownDialogs(pi, context, SOURCE),
        home,
        // One note for all the commands the answer was for: sent once, when the first of them has run, in its session.
        // With none running any more, or none that can take it, at once.
        onNote: (site, allowed, note, running) => {
          const commands = running.map((item) => item.command);
          const shared: SharedNote = { text: toModel.siteNote(site, allowed, commands, note), details: { about: [site, ...commands.map(callNamed)], note } };
          const keepers = running.flatMap((item) => (item.keep ? [item.keep] : []));
          if (!keepers.length) send(shared);
          for (const keep of keepers) keep(shared);
        },
      })));
      return loadedSites.ask(host, signal, commands);
    },
  };
  /** A no pauses the sandbox until the user's next message; the first pause says so once. */
  const pauseSandbox = () => {
    const before = sandbox.state();
    sandbox.pause();
    if (before.ready && !before.paused) current?.ui?.notify(text.sandbox.pausedNotice, "info");
    showStatus();
  };
  // The sandbox mode (16.1). Its bash takes the place of Pi's in every session, switch on or off.
  /** What lasts until the user's next message compares with this count. */
  const messages = createMessages();
  const sandbox = createSandbox({
    runtimeDir, settings, home, rules: () => rules.current().rules, message: messages.spoken, register: (tool) => pi.registerTool(tool as never), askSite: (host, signal, commands) => sites.ask(host, signal, commands), keepNote: (call, note) => keep(call, note),
    onSaveFailed: () => current?.ui.notify(text.entry.saveFailed, "warning"),
    onSecretsNotClosed: () => current?.ui.notify(text.sandbox.secretsNotClosed, "warning"),
    projectRoot: () => loaded?.project,
    closedGuesses: (command, cwd) => gate.closedGuesses(command, cwd),
    // Pi's shell settings, as its own bash gets them.
    shell: () => { try { const settings = pi.getSettings?.() as { shellPath?: string; shellCommandPrefix?: string } | undefined; return { shellPath: settings?.shellPath, commandPrefix: settings?.shellCommandPrefix }; } catch { return {}; } },
    // What another extension of the session limits commands to: then they run in a sandbox where they can only read.
    readOnly: () => capability(current?.sessionManager, "readOnly")?.(),
    ...options.sandbox,
  });
  // Allows of calls asked about only because of a variable outside the whitelist, by name.
  const assignableCounts = createAssignableCounts(layout.variables);
  const places = (project: string) => ({ home, project, user: userName, host: hostname() });
  const userName = (() => { try { return userInfo().username; } catch { return ""; } })();
  // Looks at tools' code: loaded when first needed, never on the way of a call.
  let looks: Promise<Investigations> | undefined;
  /** The looks, once loaded: what reads and what waits is theirs to say, and asked each time. */
  let loadedLooks: Investigations | undefined;
  const investigations = () => (looks ??= import("./investigate.ts").then(({ createInvestigations }) => (loadedLooks = createInvestigations({
    file: layout.investigations,
    // The model gets no file the user's rules keep from Pi: a secret, or anything in a refused directory.
    kept: (path) => ["secret", "refused"].includes(zoneOf(path, "read", rules.current().rules, environmentFor(path, home))),
    onChange: (message) => {
      showStatus();
      showWatching();
      habits.count();
      if (message) current?.ui?.notify(message.text, message.type);
    },
    // Decided about at once over an open page, or from the line under the editor, never in the way of a task.
    onEnded: () => { if (onPage) void offerRound(onPage, true); },
  }))));
  const lookingAt = () => loadedLooks?.running() ?? [];
  /** The window about a round is open, or opening: one at a time. */
  let offering = false;

  /** The context of the /permissions page open now, if one is. */
  let onPage: ExtensionContext | undefined;
  let current: ExtensionContext | undefined;

  /**
   * What the session's files say, once they are read and the sandbox has started: its
   * project, its id and the first-run guide. Undefined until then, so that nothing can take a default for them; what
   * Pi asks for meanwhile waits (`ready`).
   */
  interface Loaded extends Place {
    /** The first-run guide, when it is due in a session that can show it. */
    guide?: Guide;
  }
  let loaded: Loaded | undefined;
  let firstStart!: () => void;
  /** Settles when the latest start has loaded; before the first start, when that one has. */
  let loading: Promise<unknown> = new Promise<void>((done) => { firstStart = done; });
  /** Runs `work` with the loaded session: at once when it is, or once it is; synchronously when it can be. */
  function ready<T>(work: (session: Loaded) => T): T | Promise<Awaited<T>> {
    if (loaded) return work(loaded);
    const waiting = loading;
    return waiting.then(() => ready(work)) as Promise<Awaited<T>>;
  }

  /**
   * Permission diagnostics (`diagnostics.ts`), loaded once the user has them on, here or in another window: until then
   * nothing of them is made, and what is told below goes nowhere.
   */
  const collecting = createDiagnosticsState(layout);
  let run: Run = { kind: "unknown", screen: false };
  let endRun = () => undefined as void;
  let diagnosticsLoaded: Promise<Diagnostics> | undefined;
  let diagnosticsInstance: Diagnostics | undefined;
  const loadDiagnostics = () => (diagnosticsLoaded ??= import("./diagnostics.ts").then(async ({ createDiagnostics }) => {
    const known = await commit().catch(() => undefined);
    return (diagnosticsInstance = createDiagnostics({
      state: collecting, names: { home, user: userName, host: hostname() },
      session: () => ({ ...(current ? { manager: current.sessionManager } : {}), cwd: current?.cwd ?? "", ...(loaded ? { project: loaded.project } : {}), run }),
      tools: () => pi.getAllTools(), ownBash: isOwnBash, fromExtension: messages.fromExtension,
      about: () => ({ pi: VERSION, commit: known ?? null, node: process.versions.node, platform: process.platform, sandbox_ready: sandbox.state().ready }),
      onStopped: (why) => current?.ui?.notify(text.diagnostics.paused(why), "warning"),
      ...options.diagnostics,
    }));
  }));
  /** Tells them something. An error there is only theirs. */
  const diagnose = (work: (diagnostics: Diagnostics) => void) => { if (diagnosticsInstance) try { work(diagnosticsInstance); } catch { /* only what is collected is missing something */ } };
  /** What was sent and what arrived, in that order also where they load meanwhile: a message is not told before what was sent for it. */
  let hearing: Promise<void> | undefined;
  const hear = (work: (diagnostics: Diagnostics) => void) => {
    if (!hearing) { diagnose(work); return; }
    const mine: Promise<void> = hearing = hearing.then(() => { diagnose(work); if (hearing === mine) hearing = undefined; });
  };
  /** Parts of a message as they are now: others have them too, and can change them before permission diagnostics hear of them. What is in them is not copied. Of parts that are not plain, nothing can be told: neither words nor a list. */
  const partsNow = (parts: unknown) => (typeof parts === "string" ? parts : isPlain(parts) ? parts.map((one) => ({ ...one })) : {});
  /** A message as it is now, and its session: the user's, one that may be the user's or not, or another one, of which nothing is said. Of the user's own too, nothing more is known where it cannot be told. */
  const cameAs = (message: unknown): Came => {
    const isUsers = says(message, "role", "user");
    if (isUsers === undefined) return { role: "unknown" };
    if (!isUsers) return {};
    try {
      const manager = current?.sessionManager;
      if (isWhole(message, ["role", "content", "timestamp"])) return { role: "user", content: partsNow(message.content), timestamp: message.timestamp, ...(manager ? { manager, session: manager.getSessionId() } : {}) };
    } catch { /* below */ }
    return { role: "user" };
  };
  /** Whether messages wait in Pi. Where it cannot say, some can. */
  const waiting = (context: ExtensionContext) => { try { return context.hasPendingMessages(); } catch { return true; } };
  /** Loads them where they are on; nothing that waits for it can fail by it. */
  const startDiagnostics = async () => {
    try { if (collecting.current()) (await loadDiagnostics()).started(rules.current()); } catch { /* nothing is collected */ }
  };
  const isFolder = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };
  const diagnosticsControl: DiagnosticsControl = {
    state: () => {
      const status = diagnosticsInstance?.status();
      const bytes = collecting.size();
      const found = collecting.look(true).is;
      const paused = found === "unreadable" ? "unknown" as const : status?.stopped ?? (bytes === undefined ? "unwritable" as const : status?.full ? "full" as const : undefined);
      return { on: found === "on" || found === "unreadable", bytes, folder: layout.diagnostics, lost: status?.lost ?? 0, ...(paused ? { paused } : {}) };
    },
    // Where an answer can come from a program, nobody may have seen what is collected.
    canTurnOn: () => current?.mode === "tui" && current.hasUI,
    turnOn: async () => {
      if (!diagnosticsControl.canTurnOn()) return false;
      try { collecting.enable(); } catch { return false; }
      await startDiagnostics();
      return collecting.current(true) !== undefined;
    },
    turnOff: async () => {
      let saved = true;
      try { collecting.disable(); } catch { saved = false; }
      await diagnosticsInstance?.stopped();
      return saved;
    },
    clear: async () => {
      let done = true;
      try { collecting.clear(); } catch { done = false; }
      // Where it failed, the same collection may go on, with what this window knows of it; a new one is noticed by itself.
      if (done) await diagnosticsInstance?.stopped();
      await startDiagnostics();
      return done;
    },
    // Each first writes what this window still holds, and reads up to there.
    statistics: async (signal) => { await diagnosticsInstance?.flush(); return (await import("../../src/permissions/diagnostics/statistics.ts")).statisticsOf(layout.diagnostics, signal); },
    exportsTo: () => { const downloads = join(home, "Downloads"); return realpathSync(isFolder(downloads) ? downloads : home); },
    export: async (into, signal) => {
      await diagnosticsInstance?.flush();
      const found = collecting.look(true);
      const version = await readFile(new URL("../../package.json", import.meta.url), "utf8").then((text) => (JSON.parse(text) as { version?: string }).version, () => undefined);
      return (await import("../../src/permissions/diagnostics/export.ts")).exportSaved({
        root: layout.diagnostics, into, ...("own" in found ? { key: found.own.key } : {}), signal,
        by: { extension: version ?? "unknown", commit: (await commit().catch(() => undefined)) ?? null }, readme: await readFile(new URL("./diagnostics-export.md", import.meta.url), "utf8"),
      });
    },
    open: async (folder) => (isFolder(folder) ? (options.diagnostics?.openFolder ?? openFolder)(folder) : "missing"),
  };

  // Approve for me: it answers (6b), only once the user agreed to what it sends, which is its switch.
  // In print, JSON and RPC sessions also the flag of this run is needed. Pi gives a flag's value from the command
  // line only to the runtime of the run's own session; a subagent's session, made anew, has the default, off.
  pi.registerFlag?.(DELEGATE_FLAG, { type: "boolean", default: false, description: text.delegate.flagHelp });
  type DelegateInstance = ReturnType<typeof import("./delegate.ts").createDelegate>;
  let delegateLoaded: Promise<DelegateInstance> | undefined;
  let delegateInstance: DelegateInstance | undefined;
  const loadDelegate = () => (delegateLoaded ??= import("./delegate.ts").then(({ createDelegate, latestMessage }) => (delegateInstance = createDelegate({
    flagged: () => pi.getFlag?.(DELEGATE_FLAG) === true,
    settings: () => rules.current().delegate,
    level: () => rules.current().rules.level,
    places,
    registry: (context) => (context as ExtensionContext).modelRegistry as unknown as ClassifierRegistry | undefined,
    message: (context) => latestMessage((context as ExtensionContext).sessionManager, messages.fromExtension),
    describe: (tool) => { const found = pi.getAllTools().find((item) => item.name === tool); return found && { source: found.sourceInfo?.source, description: found.description }; },
    destructive: (tool) => catalog.identify(tool)?.destructive === true,
    note: (event, step: DelegateStep) => diagnose((diagnostics) => diagnostics.witness()?.delegate(event, step)),
  }))));
  const delegate = {
    decide(request: AskRequest, context: GateContext, place: Place, asking: Pick<Asking, "v" | "q" | "event">): Promise<Decided> | undefined {
      if (!rules.current().delegate.answering) { diagnose((diagnostics) => diagnostics.witness()?.delegate(asking.event, { state: "not-built", why: "off" })); return undefined; }
      if (delegateInstance) return delegateInstance.decide(request, context, place, asking);
      return loadDelegate().then((loadedDelegate) => loadedDelegate.decide(request, context, place, asking)) as Promise<Decided>;
    },
    forget(): void { delegateInstance?.forget(); },
    spent: (): Spent => delegateInstance?.spent() ?? { asked: 0, reused: 0, failed: 0, cost: 0 },
  };

  // The ask-for-approval tool, shown to the model once a call Approve for me did not allow was blocked.
  const approval = registerApprovalTool(pi, (call, reason, context) => ready((session) => gate.approve(call, reason, context, session)));
  /** What the user sees while it decides, and how many calls it answered in this session, for the status line. */
  let askerMod: Promise<typeof import("./asker.ts")> | undefined;
  const loadAsker = () => (askerMod ??= import("./asker.ts"));
  let defaultResponder: Responder | undefined;
  const lazyAsker: Responder = async (request, context) => (defaultResponder ??= (await loadAsker()).createAsker())(request, context);
  let thinkingFn: ReturnType<typeof import("./asker.ts").createThinking> | undefined;
  const ensureThinking = () => loadAsker().then(({ createThinking }) => (thinkingFn ??= createThinking(() => { const { answering } = rules.current().delegate; return answering ? `${answering.provider}/${answering.model}` : ""; }, undefined, options.thinkingDelay)));
  const thinking = (request: AskRequest, context: GateContext, answerMyself: () => void) => {
    if (thinkingFn) return thinkingFn(request, context, answerMyself);
    let closed = false;
    let stop: (() => void) | undefined;
    void ensureThinking().then((fn) => { if (!closed) stop = fn(request, context, answerMyself); }, () => undefined);
    return () => { closed = true; stop?.(); };
  };
  let delegateAnswered = 0;

  /** Whether Pi's bash now is the one this extension registered, and the command of a bash call. */
  const ownBash = () => isOwnBash(pi.getAllTools().find((tool) => tool.name === "bash"));
  /**
   * Pi copies its tools when it prepares a request, after `turn_start`: a bash registered later in the turn is not the
   * one the model's reply runs. So the model's call goes into the sandbox only when this bash was Pi's
   * at the start of the turn and still is. Before the first turn nothing was copied yet. A call another tool made
   * (codemode) runs with the tools Pi has when it is made: it is judged on the bash Pi has now.
   */
  let ownAtTurn: boolean | undefined;
  const runsOwnBash = (event: { parentToolCallId?: string }) => (event.parentToolCallId !== undefined || ownAtTurn !== false) && ownBash();
  const commandOf = (event: { input?: unknown }) => { const command = (event.input as { command?: unknown } | null | undefined)?.command; return typeof command === "string" ? command : ""; };
  /** What the sandbox needs to know of a call: whether this extension's bash runs it, and its command. */
  const shellCall = (event: { toolName: string; input?: unknown; parentToolCallId?: string }) => (event.toolName === "bash" ? { own: runsOwnBash(event), command: commandOf(event) } : { own: false, command: "" });
  const boxOf = ({ own, command }: ReturnType<typeof shellCall>) => sandbox.snapshot(own, command, rules.current().rules.level);
  /** What reading the skills Pi loaded needs, resolved; as Pi said before this turn. No question is asked about these reads. */
  let loadedSkills: readonly string[] = [];
  // The temporary directories are resolved once, not on the way of every call.
  const environmentAt = (cwd: string): Environment => ({ ...(options.environment?.(cwd) ?? environmentFor(cwd, home, (temporaryDirs ??= temporary()), undefined, options.searchMs)), loadedSkills });
  /**
   * The user's notes on calls they allowed, by call: each goes to the model as a message once its call has run, not in
   * the call's result, where it would read as the tool's words. Pi writes it into the session after the turn's results
   * (`triggerTurn: false`): its queue of messages gives one a request, and can be emptied by the user. A call that never ran takes its note with it.
   * A call can have more than one: an answer to its own question, and answers about sites it reached. Calls that one
   * answer about a site was for share its note, sent once. The chat shows the note from its details, never from the text.
   */
  const notes = new Map<string, SharedNote[]>();
  const keep = (call: string, note: SharedNote) => notes.set(call, [...(notes.get(call) ?? []), note]);
  const send = (note: SharedNote) => {
    if (note.sent) return;
    note.sent = true;
    pi.sendMessage({ customType: NOTE_MESSAGE, content: note.text, details: note.details, display: true }, { triggerTurn: false });
  };
  const gate = createGate({
    rules, catalog, log, message: messages.spoken, delivered: messages.delivered,
    environment: environmentAt,
    responders: options.responders ?? [lazyAsker],
    delegate: (request, context, place, asking) => {
      const deciding = delegate.decide(request, context, place, asking);
      // A call it did not allow can be asked about from now on: the tool for it is offered to the model.
      return deciding?.then((decided) => {
        if (!decided) return undefined as unknown as Decided;
        if (decided.verdict === "refuse" && context.hasUI) approval.offer();
        if (decided.verdict !== "human") { delegateAnswered++; showStatus(); }
        return decided;
      });
    },
    // While it decides, unless the user asked to see nothing.
    thinking: (request, context, answerMyself) => (rules.current().delegate.quiet ? undefined : thinking(request, context, answerMyself)),
    // A question may wait long before it is shown, for Approve for me or behind another: the gate says when it is next.
    // The question's screen is its own dialog: the notifier is told so when it first draws, not while it only waits its
    // turn or Approve for me decides unseen, and sends the permission question instead.
    screen: (context) => {
      const held = hold(context, { waiting: true });
      const own = ownDialogs(pi, held.context, SOURCE);
      return { ...held, context: own.context, end: () => { held.end(); own.end(); } };
    },
    onAnswered: () => habits.count(),
    witness: () => diagnosticsInstance?.witness(),
    lookOffer: (tool) => lookHints.has(tool),
    habit: (suggestion, project) => habits.habit(suggestion, project),
    onLook: async (context, tool) => { const { startLook } = await import("./pages/investigation.ts"); await startLook(context as unknown as PageContext, lookDependencies, tool, context.signal ? { signal: context.signal } : {}); },
    onRecorded: ({ decision, outcome, by, answer, project, kept }) => {
      // Counted by the id of the entry, which a reading of the log finds again: a decision's entry always has one.
      const id = kept?.id;
      if (id === undefined) return;
      if (by === "user" && answer === "once" && outcome === "allow") habits.allowedOnce(decision, project, id);
      habits.recorded({ ...kept!, id });
    },
    asking: (what) => pi.events.emit(EVENTS.question, { v: 1, ...what }),
    onReplaced: (context) => (context as ExtensionContext).ui?.notify(text.page.answerReplaced, "info"),
    onSaveFailed: (context) => (context as ExtensionContext).ui?.notify(text.entry.saveFailed, "warning"),
    // What the tool's looks left waits no more: loaded for it, after the answer is saved, never on the way of the call.
    onToolDecided: (tool) => { void investigations().then((looks) => looks.decidedByHand([tool])).catch(() => undefined); },
    // A no pauses the sandbox until the user's next message; a no to the model's request to run a command
    // outside it means "stay in it", and the sandbox goes on.
    onDenied: (_event, pauses) => { if (pauses && sandbox.state().ready) pauseSandbox(); },
    assignable: assignableCounts,
    box: (event) => boxOf(shellCall(event)),
    record: (id, binding) => sandbox.record(id, binding),
    // In place of a rule that would not come up again, what may hold for the rest of the session. Pi may run another bash
    // once the sandbox has started: the call is the one it was.
    activate: async (choice, event) => { const call = shellCall(event); await sandbox.activate(choice); showStatus(); return boxOf(call); },
    whyNotRun: () => sandbox.whyNotRun(),
    onNote: (event, call, note) => keep(event.toolCallId, { text: toModel.note(call, note), details: { about: [callNamed(call)], note } }),
  });

  const sandboxLine = () => {
    const state = sandbox.state();
    // You Shall Pass runs commands outside it; its own line says so.
    // Strict never lets it decide.
    if (state.folders && !sandbox.passing() && rules.current().rules.level !== "strict") return text.status.folders;
    if (!state.enabled || sandbox.passing()) return "";
    if (!state.ready) return text.status.sandboxOff(state.failure);
    // Pi runs another extension's bash: nothing goes into the sandbox, and the usual rules decide (8.3).
    if (!ownBash()) return text.sandbox.notOurs;
    return state.untranslatable.length ? text.status.sandboxHeld(state.untranslatable) : state.paused ? text.status.sandboxPaused : state.forSession ? text.status.sandboxForSession : text.status.sandbox;
  };
  /**
   * One quiet line: the permission mode, then what needs the user's attention. Where Super Footer draws the footer, each
   * part is a status of its own, so that it is a module of its own there; the mode keeps the line's key and its prefix.
   */
  function showStatus(): void {
    if (!current?.hasUI) return;
    // Another extension's line may say whether commands run in the sandbox.
    capability(current.sessionManager, "refreshStatus")?.();
    const snapshot = rules.current();
    // The mode is always shown, except while tool calls are blocked and no mode applies. You Shall Pass says what it
    // does, so that it is not forgotten on a computer that matters.
    const mode = snapshot.paused ? text.status.paused : snapshot.rules.level === "pass" ? text.status.pass : snapshot.sessionLevel ? text.status.sessionLevel(snapshot.sessionLevel) : text.status.level(snapshot.rules.level);
    const problems = [snapshot.saveError ? text.status.saveError : "", snapshot.readError ? text.status.readError : "", log.summary().lost ? text.status.logLost : ""].filter(Boolean);
    const parts = {
      delegate: snapshot.delegate.answering ? text.status.delegate.answering(delegateAnswered) : snapshot.delegate.changed ? text.status.delegate.changed : "",
      problems: problems.length ? text.status.problems(problems) : "",
      reading: lookingAt().length ? text.status.looking(lookingAt()) : "",
      sandbox: sandboxLine(),
    };
    const apart = footer.heard();
    const line = apart ? mode : [mode, ...Object.values(parts)].filter(Boolean).join(" · ");
    try {
      current.ui.setStatus(STATUS_KEY, `${text.status.prefix}: ${line}`);
      for (const [part, key] of Object.entries(STATUS_KEYS)) current.ui.setStatus(key, apart ? parts[part as keyof typeof parts] || undefined : undefined);
    } catch { /* no status line in this mode */ }
  }
  footer.onHeard(() => showStatus());
  /** Saved settings that cannot be used pause the extension: said once when found, and on the status line while so. */
  let pausedSaid: string | undefined;
  rules.onChange((snapshot) => {
    if (snapshot.paused && snapshot.paused !== pausedSaid) current?.ui?.notify(text.settings.paused(snapshot.paused), "warning");
    pausedSaid = snapshot.paused;
    diagnose((diagnostics) => diagnostics.rules(snapshot));
    showStatus();
  });

  /** The line under Pi's editor, with the key that opens what a look reads, while one reads in the terminal. */
  let watching: { ui: unknown; show: (said: string | undefined) => void } | undefined;
  /**
   * The live view's module, loaded once for the line and the view alike: a look starts both at once, and Pi's loader
   * handed the second a module still loading, whose constants were not set yet.
   */
  let lookViewLoaded: Promise<typeof import("./pages/look-view.ts")> | undefined;
  const lookView = () => (lookViewLoaded ??= import("./pages/look-view.ts"));
  function showWatching(): void {
    const context = current;
    const tui = context?.mode === "tui";
    const left = !tui || offering ? [] : loadedLooks?.waiting().map((item) => item.tool) ?? [];
    const said = !tui ? undefined : lookingAt().length ? text.investigation.watchHint(lookingAt()) : left.length ? text.investigation.decide.line(left) : undefined;
    if (!said && !watching) return;
    void lookView().then(({ watchLine }) => {
      if (watching && watching.ui !== context?.ui) { watching.show(undefined); watching = undefined; }
      if (!context || (!said && !watching)) return;
      watching ??= { ui: context.ui, show: watchLine(context.ui, (over) => {
        // A page the user opened with the key, while the model may run: what it draws is this extension's own, not a
        // question from Pi for the notifier to tell, until it closes.
        const own = ownDialogs(pi, context, SOURCE);
        const page = lookingAt().length
          ? import("./pages/investigation.ts").then(({ watchReading }) => watchReading(own.context, lookDependencies, over))
          : offerRound(own.context, over);
        void page.catch(() => undefined).finally(own.end);
      }) };
      watching.show(said);
    }).catch(() => undefined);
  }

  /**
   * The window about what waits: in Pi's place at the editor, over anything else, such as a page. Once it closes, a result
   * that came after it opened gets a window over a page that is open. Each one more takes a new result, so this ends, also
   * when a window could not be drawn at all; what the user left with Esc is not raised again until a round ends.
   */
  async function offerRound(context: ExtensionContext, over: boolean): Promise<void> {
    const loaded = loadedLooks;
    if (offering || !loaded) return;
    offering = true;
    const ids = () => loaded.waiting().map((item) => item.finding!.made.id);
    const known = new Set(ids());
    showWatching();
    try {
      const session = await ready((now) => now);
      // Over a page that is open, which is back as it was once this is answered.
      await (await pages()).openPermissions(context as unknown as PageContext, pageDependencies(session), "round", over);
    } catch { /* the window could not be shown: the results still wait */ }
    offering = false;
    if (loaded.closing()) return;
    if (onPage && !loaded.running().length && ids().some((id) => !known.has(id))) void offerRound(onPage, true);
    else showWatching();
  }

  /** Tools whose question offers a look at their code: allowed one call at a time again and again, with code to read, not looked at yet. */
  const lookHints = new Set<string>();
  const refreshLookHints = async (tools: readonly string[]) => {
    const next = new Set<string>();
    if (tools.length) {
      const [{ lookable }, loaded] = await Promise.all([import("./pages/investigation.ts"), investigations()]);
      const can = new Set((await lookable(lookDependencies)).map((item) => item.name));
      // Looked at means it gave a result: one that failed or that the user stopped is offered again, as a
      // look cancelled at its question is. One that reads now is not offered meanwhile: choosing it would start it over.
      const running = new Set(loaded.running());
      const looked = new Set((await loaded.list()).filter((item) => item.finding).map((item) => item.tool));
      for (const tool of tools) if (can.has(tool) && !looked.has(tool) && !running.has(tool)) next.add(tool);
    }
    lookHints.clear();
    for (const tool of next) lookHints.add(tool);
  };
  /** How often the user allowed what a question offered, one call at a time, as the log shows. */
  const habits = createHabits(log, catalog, refreshLookHints);

  const resolve = (path: string) => environmentFor(path, home).realpath(path);
  // The pages are loaded when first opened; if that fails, the commands fall back to text.
  const pages = () => import("./pages/main.ts");
  /** What a look at a tool's code needs; nothing of the session. */
  const lookDependencies = {
    investigations, identify: (name: string) => catalog.identify(name),
    tool: (name: string) => pi.getAllTools().find((tool) => tool.name === name),
    toolNames: () => pi.getAllTools().filter((tool) => tool.name !== LOADOUT_TOOL).map((tool) => tool.name),
    thinking: () => { try { return pi.getThinkingLevel?.(); } catch { return undefined; } },
    home, view: lookView,
  };
  /** What the pages need, for the session they are opened in. */
  const pageDependencies = (session: Loaded) => ({
    assignable: assignableCounts,
    // The status line follows what the sandbox's page changes.
    sandbox: { ...sandbox, save: async (on: boolean, since?: Parameters<typeof sandbox.save>[1]) => { const saved = await sandbox.save(on, since); showStatus(); return saved; } },
    rules, log, home, resolve, projectRoot: () => session.project, temporary, delegateSpent: () => delegate.spent(),
    // This extension's own ask-for-approval tool, and the tool sets' own tool, are not ones to decide about.
    toolNames: () => pi.getAllTools().filter((tool) => !catalog.identify(tool.name)?.builtin && tool.name !== LOADOUT_TOOL && !(tool.name === APPROVAL_TOOL && approval.own())).map((tool) => tool.name),
    identify: (name: string) => catalog.identify(name),
    look: lookDependencies, diagnostics: diagnosticsControl,
    ruleCount: (id: string) => habits.ruleCount(id),
  });

  /**
   * What this lends the session's other extensions (`../shared/capabilities.ts`): whether commands run in the sandbox now,
   * its own way to ask the user, which a limit on the tools does not speak about, and reading tools' code, whose results
   * a page of theirs shows. Put in place when a session starts.
   */
  const lent = lend({
    // Where there can be no sandbox, nothing is said of one: a page of another extension offers nothing that needs it.
    ...(sandbox.available ? { sandboxed: () => sandbox.state().ready && ownBash() } : {}),
    internalTools: () => (approval.own() ? [APPROVAL_TOOL] : []),
    codeReader: {
      all: async () => (await (await investigations()).all()).map((item) => {
        const now = catalog.identify(item.tool);
        const current = item.finding !== undefined && now?.source === item.finding.made.source && now?.schema === item.finding.made.schema;
        return { tool: item.tool, current, ...(item.finding ? { finding: { changes: item.finding.changes, sendsOut: item.finding.sendsOut } } : {}) };
      }),
      lookable: async () => (await (await import("./pages/investigation.ts")).lookable(lookDependencies)).map((item) => item.name),
      start: async (context, tools) => { await (await import("./pages/investigation.ts")).startLooks(context as PageContext, lookDependencies, tools, true); },
    },
  });
  /**
   * A limit on the session's tools, if another extension set one. That extension checks each call itself, and its check
   * is the one that holds. It is asked here as well, with the same check, for what that one cannot see: before the gate,
   * so that no question is asked about a call it refuses when it is loaded after this one; and after an answer, as the
   * limit may have changed while the question waited.
   */
  const limit = (event: ToolCallEvent, context: ExtensionContext) => capability(context.sessionManager, "toolFilter")?.(event, context);

  const temporary = () => (options.temporary ?? [tmpdir(), "/tmp"]).map((path) => resolve(path));
  let temporaryDirs: string[] | undefined;

  /** Takes back this session's request that pi-subagents' children load this extension. */
  let releaseSubagents = () => undefined as void;
  let releaseTyping = () => undefined as void;
  const hidden = hideValues(pi);
  pi.on("session_start", (event, context) => {
    // Pi's context of a session that ended can no longer be read, and what this start goes on doing may end after it:
    // that work takes the context's values now. The rest reaches the session through `current`, which its end clears.
    const { cwd, hasUI } = context;
    // Keys typed from now on count: a question waits until the user has stopped typing.
    releaseTyping();
    releaseTyping = context.hasUI ? watchTyping(context.ui) : () => undefined;
    hidden.learn(context.cwd);
    lent.bind(context.sessionManager);
    endRun();
    ({ run, end: endRun } = sessionRun(context, options.sandbox?.environment?.()));
    // Before anything waits: Pi awaits this handler before its first request, which then has this bash.
    sandbox.preload(context.cwd);
    releaseSubagents();
    releaseSubagents = requireInSubagents(context.sessionManager.getSessionId(), "pi-permissions", new URL("./index.ts", import.meta.url));
    current = context;
    catalog.invalidate();
    delegate.forget();
    gate.forgetApprovals();
    delegateAnswered = 0;
    // Another session's is no longer this one's: what Pi asks for from now on waits for this one (`ready`).
    loaded = undefined;
    // A session without a file is not kept by Pi either: its grants stay in memory.
    const session = context.sessionManager.getSessionFile() ? context.sessionManager.getSessionId() : undefined;
    const projectFound = findProjectRoot(cwd).catch(() => cwd);
    const rulesLoaded = (async () => {
      const project = await projectFound;
      return { project, read: await rules.load({ cwd, projectRoot: project, sessionId: session }) };
    })();
    // The sandbox's start is taken now, so that a session closed before the rules are loaded stops it too.
    const sandboxStarted = sandbox.start({ cwd, sessionId: context.sessionManager.getSessionId() }, rulesLoaded);
    // Once per session start. Nothing waits for it; its time is the start's, whenever it is written.
    const time = new Date().toISOString();
    void commit().then((known) => { if (known) log.record({ kind: "session", time, ...(session ? { session } : {}), commit: known }); }, () => undefined);
    const started = (async (): Promise<Loaded> => {
      const [{ project, read }] = await Promise.all([rulesLoaded, sandboxStarted.catch(() => undefined), preloadEvaluate()]);
      await startDiagnostics();
      if (rules.current().delegate.answering) { void loadDelegate().catch(() => undefined); void ensureThinking().catch(() => undefined); }
      const guide = read.guideDue && hasUI ? await import("./guide.ts").then(({ prepareGuide }) => prepareGuide(context, event.reason === "startup", project, { rules, home, resolve, temporary })).catch(() => undefined) : undefined;
      return { project, ...(session ? { session } : {}), ...(guide ? { guide } : {}) };
    })().catch((): Loaded => ({ project: cwd, ...(session ? { session } : {}) }));
    loading = started.then((now) => { loaded = now; });
    // Whoever waited for the first start waits for this one now.
    firstStart();
    void loading.then(() => {
      showStatus();
      habits.count();
    });
  });
  // Tools are looked up again each turn. `mcp_servers_change` is deliberately not handled: in Pi,
  // handling it declares this extension to be the one that connects MCP servers.
  pi.on("turn_start", () => { catalog.invalidate(); ownAtTurn = ownBash(); diagnose((diagnostics) => diagnostics.toolsChanged()); if (!diagnosticsInstance && collecting.current()) void startDiagnostics(); });
  pi.on("context_with_system", (event) => {
    const messages = hidden.request(event.messages);
    return messages === event.messages ? undefined : { messages };
  });
  // What is still queued when the run ends was not delivered (an aborted run hands it back to the editor).
  pi.on("agent_end", () => { messages.runEnded(); sandbox.runEnded(); gate.runEnded(); notes.clear(); diagnose((diagnostics) => diagnostics.runEnded()); });
  pi.on("agent_settled", (_event, context) => { const queued = waiting(context); hear((diagnostics) => diagnostics.settled(queued)); });
  // The model is told where sandboxed commands can write and which sites they can read, once the sandbox has started.
  pi.on("before_agent_start", (event) => {
    loadedSkills = skillReads(event.systemPromptOptions?.skills ?? [], home, (options.environment?.(home) ?? environmentFor(home, home)).realpath);
    // From the start and whatever happens later: its place in a request never moves, so a provider's cached prefix stays.
    if (event.systemPromptOptions?.sections) event.systemPromptOptions.sections.hidden_values = toModel.hidden.note;
    const sections = () => ready(() => {
    const boundary = ownBash() ? sandbox.boundary() : undefined;
      if (boundary) event.systemPromptOptions.sections.sandbox = toModel.sandbox(boundary.writable, boundary.domains);
      else if (ownBash() && sandbox.closesSecrets()) event.systemPromptOptions.sections.secrets_closed = toModel.secretsClosed;
    });
    // Permission diagnostics turned on in another window since this session began.
    return !diagnosticsInstance && collecting.current() ? startDiagnostics().then(sections) : sections();
  });
  // The user writes again: a turn they stopped is over, and the sandbox takes questions over again. A message typed
  // while the model works is queued; it is the next message when it reaches the model.
  pi.on("input", (event, context) => {
    messages.input(event as Parameters<typeof messages.input>[0]);
    // What Pi is started with (`pi "…"`) comes while permission diagnostics are still loading.
    // Before the rules are loaded, only their code: the session's start tells them the rules.
    if (!hearing && !diagnosticsInstance && collecting.current()) hearing = (loaded ? startDiagnostics() : loadDiagnostics()).then(() => undefined, () => undefined);
    if (hearing || diagnosticsInstance) {
      const { source, text, images } = event;
      const sent = { source, text, images: images && partsNow(images) };
      const queued = waiting(context);
      hear((diagnostics) => diagnostics.input(sent, queued));
    }
    showStatus();
  });
  pi.on("message_start", (event) => {
    const { message } = event as { message?: Parameters<typeof messages.reached>[0] };
    messages.reached(message);
    if (hearing || diagnosticsInstance) {
      const came = cameAs(message);
      hear((diagnostics) => diagnostics.reached(message, came));
    }
    showStatus();
  });
  // The guide, if it is due: Pi awaits this before each request to the model, after the user's message is shown.
  pi.on("context", async (_event, context) => {
    if (context?.hasUI) await ready((session) => session.guide?.(context));
  });
  pi.on("tool_call", (event, context) => {
    current = context;
    // A call with the id of an earlier one that was allowed and then blocked by someone else.
    notes.delete(event.toolCallId);
    // Never a throw or a rejection at Pi, which would show the raw error: an error here blocks the call.
    const cannotJudge = () => refusedBy("error", { block: true as const, reason: text.entry.cannotJudge });
    /** The call as the model wrote it: its hidden values are never told. */
    let seen: unknown = event.input;
    /** Stopped by something else than the rules, which the gate does not see: only permission diagnostics are told. */
    const refusedBy = <T>(why: string, stop: T): T => { if (stop) diagnose((diagnostics) => diagnostics.refused({ ...event, input: seen }, context.cwd, why)); return stop; };
    const proceed = () => {
      const unusable = hidden.check(event);
      if (unusable) return refusedBy("hidden-value", unusable);
      // The path of a file tool, as the file Pi opens: what is judged below is what runs.
      const given = givePath(event, context.cwd, (tool) => catalog.identify(tool), environmentAt);
      if (given && "block" in given) return refusedBy("path", given);
      const judged = given?.judged;
      // The set may have changed while a question waited. A call that goes on gets its hidden values last of all;
      // the gate keeps its own copy of the input, as a log line can be written after the call went on.
      const finish = (stop: { block: true; reason: string } | undefined) => {
        if (stop) return refusedBy("tool-set", stop);
        hidden.restore(event);
        return refusedBy("search-not-listed", searchOnly(event, context.cwd, { catalog, rules, environment: environmentAt, unseenAllowed: (id) => gate.unseenAllowed(id) }, judged));
      };
      const after = (result: Awaited<ReturnType<typeof gate.check>>) => {
        if (result) return result;
        const recheck = limit(event, context);
        return recheck instanceof Promise ? recheck.then(finish).catch(cannotJudge) : finish(recheck);
      };
      // The gate's own copy, with the path as the judgement reads it.
      const input = structuredClone(event.input);
      if (judged !== undefined) (input as { path: string }).path = judged;
      seen = input;
      const result = ready((session) => gate.check({ toolName: event.toolName, input, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId }, context, session));
      return result instanceof Promise ? result.then(after).catch(cannotJudge) : after(result);
    };
    try {
      // Asking the user is what the question does anyway: this extension's own ask-for-approval tool is not asked about.
      if (event.toolName === APPROVAL_TOOL && approval.own()) return undefined;
      const outside = limit(event, context);
      if (outside instanceof Promise) return outside.then((blocked) => refusedBy("tool-set", blocked) ?? proceed()).catch(cannotJudge);
      if (outside) return refusedBy("tool-set", outside);
      return proceed();
    } catch {
      return cannotJudge();
    }
  });
  // How the call ran, for the log: only queued, never its output, and Pi's result stays as it is.
  pi.on("tool_result", (event) => {
    try {
      const ran = event.toolName === "bash" ? sandbox.ran(event.toolCallId) : undefined;
      gate.finished(event.toolCallId, event.isError === true, ran);
      diagnose((diagnostics) => diagnostics.ran(event.toolCallId, ran?.command));
    } catch { /* a log that fails affects nothing but the log */ }
    const kept = notes.get(event.toolCallId);
    if (kept !== undefined && notes.delete(event.toolCallId)) kept.forEach(send);
    return undefined;
  });
  pi.on("tool_execution_end", (event) => { diagnose((diagnostics) => diagnostics.ended(event)); });
  pi.on("session_shutdown", async () => {
    // The session is over: nothing shows on its screen any more, and Pi's context of it can no longer be read once this ends.
    current = undefined;
    releaseSubagents();
    releaseTyping();
    endRun();
    // Let the log write its last lines; two seconds at most. Answers are saved when given.
    // A look at a tool's code that is still running stops, and is kept as stopped.
    // An answer still waiting for the model's judgement is written now, without it.
    try {
      gate.writeWaiting();
      await Promise.race([Promise.all([log.flush(), diagnosticsInstance?.close(), looks?.then((loaded) => loaded.shutdown()), sandbox.stop()]), new Promise((done) => setTimeout(done, 2000).unref())]);
    } finally {
      // Last: until the sandbox is down, what this lends still holds.
      lent.release();
    }
  });

  registerCommand(pi, "permissions", "permissions", {
    description: text.entry.commandDescription,
    getArgumentCompletions: completions,
    handler: async (args, context) => {
      current = context;
      const session = await ready((now) => now);
      // Opened before the first message: the guide first, as it would have come then.
      if (!args.trim() && context.hasUI) await session.guide?.(context);
      const dependencies = pageDependencies(session);
      const open = async (target: unknown, start?: "tools" | "log" | "delegate" | "diagnostics" | "export") => {
        onPage = context;
        try { await (await pages()).openPermissions(target as PageContext, dependencies, start); }
        catch { context.ui.notify(statusText(rules.current(), log.summary(), { folders: sandbox.state().folders, sandbox: sandbox.state().forSession })); }
        finally { onPage = undefined; }
      };
      const describeDelegate = async () => (await (await import("./pages/delegate.ts")).describeDelegate({ rules, spent: () => delegate.spent() })).lines.join("\n");
      const sessionFolders = { allowed: () => ({ folders: sandbox.state().folders, sandbox: sandbox.state().forSession }), forget: async () => { await sandbox.forget(); showStatus(); } };
      const passSandbox = { on: () => sandbox.state().inPass, enabled: () => sandbox.switchedOn(), running: () => sandbox.state().ready, used: () => sandbox.state().usedInPass, set: (on: boolean, session: boolean) => sandbox.passInSandbox(on, session) };
      const { runCommand } = await import("./commands.ts");
      await runCommand(args, context, { rules, log, home, temporary: () => (temporaryDirs ??= temporary()), layout, open, describeDelegate, sessionFolders, passSandbox, diagnostics: diagnosticsControl });
      showStatus();
      habits.count();
    },
  });


  return {
    /** Whether this session's files are read and its sandbox started: for tests, which then need not count turns. */
    loaded: () => loaded !== undefined,
    /** Permission diagnostics, where they are or were on in this process: for tests. */
    diagnostics: () => diagnosticsLoaded,
    gate, rules, log, catalog, delegate, sandbox, /** Resolves when the answers have been counted after the last one. */ counted: () => habits.counted(),
    /** For tests: resolves when no look at a tool's code is running and what came of it is counted. */
    investigations: { settled: async () => { if (looks) await (await looks).settled(); await habits.counted(); }, deciding: () => loadedLooks?.waiting().map((item) => item.tool) ?? [] },
  };
}

export default function permissions(pi: ExtensionAPI, options?: PermissionsOptions): void {
  createPermissions(pi, options);
}
