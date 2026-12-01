/**
 * The permission extension's entry: wires Pi's events to the gate and registers `/permissions`.
 * The factory reads one file, the tool sets' (Pi takes their shortcuts only at load); rules load when a session starts.
 */
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createEditToolDefinition, createFindToolDefinition, createGrepToolDefinition, createLsToolDefinition, createReadToolDefinition, createWriteToolDefinition,
  type ExtensionAPI, type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import { createAssignableCounts } from "../../src/permissions/assignable-counts.ts";
import { createAuditLog } from "../../src/permissions/audit-log.ts";
import { createCatalog, schemaHash } from "../../src/permissions/catalog.ts";
import { commitOf } from "../../src/permissions/commit.ts";
import { zoneOf } from "../../src/permissions/evaluate/paths.ts";
import type { Environment } from "../../src/permissions/evaluate/types.ts";
import { skillReads } from "../../src/permissions/rules/directories.ts";
import { createRulesStore, findProjectRoot } from "../../src/permissions/rules/store.ts";
import { layoutOf } from "../../src/permissions/storage/layout.ts";
import { createSettingsStore, type Notice } from "../../src/permissions/storage/settings.ts";
import { registerApprovalTool } from "./approval-tool.ts";
import { createAsker, createThinking } from "./asker.ts";
import { completions, runCommand } from "./commands.ts";
import { fromHome, statusText, text } from "./copy.ts";
import { environmentFor } from "./environment.ts";
import { createMessages } from "./messages.ts";
import { createDelegate, DELEGATE_FLAG, latestMessage, type ClassifierRegistry } from "./delegate.ts";
import { createGate, type Place, type Responder } from "./gate.ts";
import { prepareGuide, type Guide } from "./guide.ts";
import { createHabits } from "./habits.ts";
import { hideValues } from "./hidden.ts";
import type { Investigations } from "./investigate.ts";
import { APPROVAL_TOOL, toModel } from "./model-copy.ts";
import type { PageContext } from "./pages/main.ts";
import { createSandbox, isOwnBash, removeReadOnlyFolders, type SandboxOptions } from "./sandbox.ts";
import { packageFolder } from "../shared/folder.ts";
import { hold } from "../shared/screen.ts";
import { watchTyping } from "../shared/typing.ts";
import { searchOnly } from "./search-only.ts";
import { givePath } from "./native-path.ts";
import { createSiteQuestions } from "./sites.ts";
import { requireInSubagents } from "./subagents.ts";
import { table } from "../../src/permissions/evaluate/table.ts";
import { createToolsets } from "../toolsets/index.ts";

export interface PermissionsOptions {
  /** The folder that holds this extension's own (`permissions/`). Default: `<agent dir>/pi-lot-pack`. */
  runtimeDir?: string;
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
}

const STATUS_KEY = "permissions";

export function createPermissions(pi: ExtensionAPI, options: PermissionsOptions = {}) {
  const home = options.home ?? homedir();
  const runtimeDir = options.runtimeDir ?? packageFolder();
  const layout = layoutOf(runtimeDir);
  // The saved settings, one document for the rules and the sandbox. What happened to the copy is told once.
  const settings = createSettingsStore(layout, (notice: Notice) => current?.ui?.notify(notice.kind === "restored" ? text.settings.restored(fromHome(layout.copy, home), fromHome(notice.aside, home)) : text.settings.copyNotUpdated(fromHome(layout.copy, home)), "warning"));
  // /tmp is read and change, the system's temporary folder read only, both shared with other programs.
  const rules = createRulesStore({ runtimeDir, home, settings, shared: options.shared ?? { change: ["/tmp"], read: [options.temporary?.[0] ?? tmpdir()] } });
  const log = createAuditLog({ directory: layout.logs });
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
  const sites = createSiteQuestions({
    context: () => current, inTurn: (ask) => gate.inTurn(ask),
    mayAsk: () => rules.current().rules.level !== "strict" && !sandbox.state().paused,
    record: (entry) => log.record({ time: new Date().toISOString(), session: current?.sessionManager.getSessionId(), project: loaded?.project, tool: "bash", decision: "ask", reason: "sandbox-site", ...entry }),
    onDenied: () => pauseSandbox(),
    home,
  });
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
    runtimeDir, settings, home, rules: () => rules.current().rules, message: messages.spoken, register: (tool) => pi.registerTool(tool as never), askSite: (host, signal, commands) => sites.ask(host, signal, commands),
    onSaveFailed: () => current?.ui.notify(text.entry.saveFailed, "warning"),
    onSecretsNotClosed: () => current?.ui.notify(text.sandbox.secretsNotClosed, "warning"),
    projectRoot: () => loaded?.project,
    // Pi's shell settings, as its own bash gets them.
    shell: () => { try { const settings = pi.getSettings?.() as { shellPath?: string; shellCommandPrefix?: string } | undefined; return { shellPath: settings?.shellPath, commandPrefix: settings?.shellCommandPrefix }; } catch { return {}; } },
    readOnly: () => toolsets.readOnly(),
    ...options.sandbox,
  });
  // Allows of calls asked about only because of a variable outside the whitelist, by name (scope table 2.1).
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
  let loads = 0;
  let firstStart!: () => void;
  /** Settles when the latest start has loaded; before the first start, when that one has. */
  let loading: Promise<unknown> = new Promise<void>((done) => { firstStart = done; });
  /** Runs `work` with the loaded session: at once when it is, or once it is; synchronously when it can be. */
  function ready<T>(work: (session: Loaded) => T): T | Promise<Awaited<T>> {
    if (loaded) return work(loaded);
    const waiting = loading;
    return waiting.then(() => ready(work)) as Promise<Awaited<T>>;
  }

  // Approve for me: it answers (6b), only once the user agreed to what it sends, which is its switch.
  // In print, JSON and RPC sessions also the flag of this run is needed. Pi gives a flag's value from the command
  // line only to the runtime of the run's own session; a subagent's session, made anew, has the default, off.
  pi.registerFlag?.(DELEGATE_FLAG, { type: "boolean", default: false, description: text.delegate.flagHelp });
  const delegate = createDelegate({
    flagged: () => pi.getFlag?.(DELEGATE_FLAG) === true,
    settings: () => rules.current().delegate,
    level: () => rules.current().rules.level,
    places,
    registry: (context) => (context as ExtensionContext).modelRegistry as unknown as ClassifierRegistry | undefined,
    message: (context) => latestMessage((context as ExtensionContext).sessionManager, messages.fromExtension),
    describe: (tool) => { const found = pi.getAllTools().find((item) => item.name === tool); return found && { source: found.sourceInfo?.source, description: found.description }; },
    destructive: (tool) => catalog.identify(tool)?.destructive === true,
  });

  // The ask-for-approval tool, shown to the model once a call Approve for me did not allow was blocked.
  const approval = registerApprovalTool(pi, (call, reason, context) => ready((session) => gate.approve(call, reason, context, session)));
  /** What the user sees while it decides, and how many calls it answered in this session, for the status line. */
  const thinking = createThinking(() => { const { answering } = rules.current().delegate; return answering ? `${answering.provider}/${answering.model}` : ""; }, undefined, options.thinkingDelay);
  let delegateAnswered = 0;

  /** Whether Pi's bash now is the one this extension registered, and the command of a bash call. */
  const ownBash = () => isOwnBash(pi.getAllTools().find((tool) => tool.name === "bash"));
  /**
   * Pi copies its tools when it prepares a request, after `turn_start`: a bash registered later in the turn is not the
   * one the model's reply runs (A/B run 7, 2c). So the model's call goes into the sandbox only when this bash was Pi's
   * at the start of the turn and still is. Before the first turn nothing was copied yet. A call another tool made
   * (codemode) runs with the tools Pi has when it is made: it is judged on the bash Pi has now.
   */
  let ownAtTurn: boolean | undefined;
  const runsOwnBash = (event: { parentToolCallId?: string }) => (event.parentToolCallId !== undefined || ownAtTurn !== false) && ownBash();
  const commandOf = (event: { input?: unknown }) => { const command = (event.input as { command?: unknown } | null | undefined)?.command; return typeof command === "string" ? command : ""; };
  /** Whether the model asked to run this bash call outside the sandbox. */
  const askedOutside = (event: { input?: unknown }) => (event.input as { outsideSandbox?: unknown } | null | undefined)?.outsideSandbox === true;
  /** What reading the skills Pi loaded needs, resolved; as Pi said before this turn. No question is asked about these reads. */
  let loadedSkills: readonly string[] = [];
  // The temporary directories are resolved once, not on the way of every call.
  const environmentAt = (cwd: string): Environment => ({ ...(options.environment?.(cwd) ?? environmentFor(cwd, home, (temporaryDirs ??= temporary()), undefined, options.searchMs)), loadedSkills });
  const gate = createGate({
    rules, catalog, log, message: messages.spoken, delivered: messages.delivered,
    environment: environmentAt,
    responders: options.responders ?? [createAsker()],
    delegate: (request, context, place) => {
      const deciding = delegate.decide(request, context, place);
      // A call it did not allow can be asked about from now on: the tool for it is offered to the model.
      return deciding?.then((decided) => {
        if (decided.verdict === "refuse" && context.hasUI) approval.offer();
        if (decided.verdict !== "human") { delegateAnswered++; showStatus(); }
        return decided;
      });
    },
    // While it decides, unless the user asked to see nothing.
    thinking: (request, context, answerMyself) => (rules.current().delegate.quiet ? undefined : thinking(request, context, answerMyself)),
    // A question may wait long before it is shown, for Approve for me or behind another: the gate says when it is next.
    screen: (context) => hold(context, { waiting: true }),
    onAnswered: () => habits.count(),
    lookOffer: (tool) => lookHints.has(tool),
    habit: (suggestion, project) => habits.habit(suggestion, project),
    onLook: async (context, tool) => { const { startLook } = await import("./pages/investigation.ts"); await startLook(context as unknown as PageContext, lookDependencies, tool); },
    onRecorded: ({ decision, outcome, by, answer, project }) => {
      if (by === "user" && answer === "once" && outcome === "allow") habits.allowedOnce(decision, project);
    },
    emit: (channel, payload) => pi.events.emit(channel, payload),
    onReplaced: (context) => (context as ExtensionContext).ui?.notify(text.page.answerReplaced, "info"),
    onSaveFailed: (context) => (context as ExtensionContext).ui?.notify(text.entry.saveFailed, "warning"),
    // A no pauses the sandbox until the user's next message; a no to the model's request to run a command
    // outside it means "stay in it", and the sandbox goes on.
    onDenied: (event) => { if (event.toolName === "bash" && askedOutside(event)) return; if (sandbox.state().ready) pauseSandbox(); },
    assignable: assignableCounts,
    sandbox: (decision, event) => sandbox.takes(decision, event.toolCallId, runsOwnBash(event), commandOf(event), askedOutside(event)),
    inside: (event) => event.toolName === "bash" && sandbox.holds(runsOwnBash(event)),
    closesSecrets: () => sandbox.closesSecrets(),
    outside: (event, decision) => event.toolName === "bash" && sandbox.goesOutside(runsOwnBash(event), commandOf(event), askedOutside(event), decision.facts.paths),
    onAllowed: (event, decision, shownOutside) => { if (event.toolName === "bash") sandbox.approve(event.toolCallId, runsOwnBash(event), commandOf(event), askedOutside(event), decision.facts.paths, shownOutside); },
  });

  const sandboxLine = () => {
    const state = sandbox.state();
    // You Shall Pass runs commands outside it; its own line says so.
    if (!state.enabled || sandbox.passing()) return "";
    if (!state.ready) return text.status.sandboxOff(state.failure);
    // Pi runs another extension's bash: nothing goes into the sandbox, and the usual rules decide (8.3).
    if (!ownBash()) return text.sandbox.notOurs;
    return state.untranslatable.length ? text.status.sandboxHeld(state.untranslatable) : state.paused ? text.status.sandboxPaused : text.status.sandbox;
  };
  /** One quiet line: the permission mode, then what needs the user's attention. */
  function showStatus(): void {
    if (!current?.hasUI) return;
    const snapshot = rules.current();
    const parts = [
      snapshot.paused ? text.status.paused : "",
      // The mode is always shown, except while tool calls are blocked and no mode applies. You Shall
      // Pass says what it does, so that it is not forgotten on a computer that matters.
      snapshot.paused ? "" : snapshot.rules.level === "pass" ? text.status.pass : snapshot.sessionLevel ? text.status.sessionLevel(snapshot.sessionLevel) : text.status.level(snapshot.rules.level),
      snapshot.delegate.answering ? text.status.delegate.answering(delegateAnswered) : snapshot.delegate.changed ? text.status.delegate.changed : "",
      snapshot.saveError ? text.status.saveError : "",
      snapshot.readError ? text.status.readError : "",
      log.summary().lost ? text.status.logLost : "",
      lookingAt().length ? text.status.looking(lookingAt()) : "",
      sandboxLine(),
    ].filter(Boolean);
    try { current.ui.setStatus(STATUS_KEY, parts.length ? `${text.status.prefix}: ${parts.join(" · ")}` : undefined); } catch { /* no status line in this mode */ }
  }
  /** Saved settings that cannot be used pause the extension: said once when found, and on the status line while so. */
  let pausedSaid: string | undefined;
  rules.onChange((snapshot) => {
    if (snapshot.paused && snapshot.paused !== pausedSaid) current?.ui?.notify(text.settings.paused(snapshot.paused), "warning");
    pausedSaid = snapshot.paused;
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
        if (lookingAt().length) { void import("./pages/investigation.ts").then(({ watchReading }) => watchReading(context, lookDependencies, over)).catch(() => undefined); return; }
        void offerRound(context, over);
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
    toolNames: () => pi.getAllTools().map((tool) => tool.name),
    thinking: () => { try { return pi.getThinkingLevel?.(); } catch { return undefined; } },
    home, view: lookView,
  };
  /** What the pages need, for the session they are opened in. */
  const pageDependencies = (session: Loaded) => ({
    assignable: assignableCounts,
    // The status line follows what the sandbox's page changes.
    sandbox: { ...sandbox, save: async (on: boolean, since?: Parameters<typeof sandbox.save>[1]) => { const saved = await sandbox.save(on, since); showStatus(); return saved; } },
    rules, log, home, resolve, projectRoot: () => session.project, temporary, delegateSpent: () => delegate.spent(),
    // This extension's own ask-for-approval tool is not one to decide about.
    toolNames: () => pi.getAllTools().filter((tool) => !catalog.identify(tool.name)?.builtin && !(tool.name === APPROVAL_TOOL && approval.own())).map((tool) => tool.name),
    identify: (name: string) => catalog.identify(name),
    look: lookDependencies,
  });

  // Which tools the model may use. Its `check` comes before the gate, and again after an answer.
  const toolsets = createToolsets(pi, {
    beforeReplace: removeReadOnlyFolders, state: layout.state, home, sessions: join(dirname(runtimeDir), "pi-only-sessions"), internal: [APPROVAL_TOOL],
    sandboxed: () => sandbox.state().ready && ownBash(),
    refused: ({ tool, call, set }) => log.record({ time: new Date().toISOString(), session: current?.sessionManager.getSessionId(), project: loaded?.project, call, tool, outcome: "deny", decision: "deny", reason: `tool-set:${set}`, by: "default", summary: tool }),
    looks: {
      all: async () => (await investigations()).all(),
      lookable: async () => (await (await import("./pages/investigation.ts")).lookable(lookDependencies)).map((item) => item.name),
      current: (item) => { const now = catalog.identify(item.tool); return item.finding !== undefined && now?.source === item.finding.made.source && now?.schema === item.finding.made.schema; },
      start: async (context, tools) => { await (await import("./pages/investigation.ts")).startLooks(context as unknown as PageContext, lookDependencies, tools, true); },
    },
  });

  const temporary = () => (options.temporary ?? [tmpdir(), "/tmp"]).map((path) => resolve(path));
  let temporaryDirs: string[] | undefined;

  /** Takes back this session's request that pi-subagents' children load this extension. */
  let releaseSubagents = () => undefined as void;
  let releaseTyping = () => undefined as void;
  const hidden = hideValues(pi);
  pi.on("session_start", (event, context) => {
    // Keys typed from now on count: a question waits until the user has stopped typing.
    releaseTyping();
    releaseTyping = context.hasUI ? watchTyping(context.ui) : () => undefined;
    hidden.learn(context.cwd);
    // Before anything waits: Pi awaits this handler before its first request, which then has this bash (A/B run 7, 2c).
    sandbox.preload(context.cwd);
    toolsets.restore(context);
    releaseSubagents();
    releaseSubagents = requireInSubagents(context.sessionManager.getSessionId());
    current = context;
    catalog.invalidate();
    delegate.forget();
    gate.forgetApprovals();
    delegateAnswered = 0;
    // Another session's is no longer this one's: what Pi asks for from now on waits for this one (`ready`).
    loaded = undefined;
    const mine = ++loads;
    // A session without a file is not kept by Pi either: its grants stay in memory.
    const session = context.sessionManager.getSessionFile() ? context.sessionManager.getSessionId() : undefined;
    const projectFound = findProjectRoot(context.cwd).catch(() => context.cwd);
    const rulesLoaded = (async () => {
      const project = await projectFound;
      return { project, read: await rules.load({ cwd: context.cwd, projectRoot: project, sessionId: session }) };
    })();
    // The sandbox's start is taken now, so that a session closed before the rules are loaded stops it too.
    const sandboxStarted = sandbox.start({ cwd: context.cwd, sessionId: context.sessionManager.getSessionId() }, rulesLoaded);
    // Once per session start. Nothing waits for it; its time is the start's, whenever it is written.
    const time = new Date().toISOString();
    void commit().then((known) => { if (known) log.record({ kind: "session", time, ...(session ? { session } : {}), commit: known }); }, () => undefined);
    const started = (async (): Promise<Loaded> => {
      const [{ project, read }] = await Promise.all([rulesLoaded, sandboxStarted.catch(() => undefined)]);
      const guide = read.guideDue && context.hasUI ? await prepareGuide(context, event.reason === "startup", project, { rules, home, resolve, temporary }).catch(() => undefined) : undefined;
      return { project, ...(session ? { session } : {}), ...(guide ? { guide } : {}) };
    })().catch((): Loaded => ({ project: context.cwd, ...(session ? { session } : {}) }));
    loading = started.then((now) => { if (mine === loads) loaded = now; });
    // Whoever waited for the first start waits for this one now.
    firstStart();
    void loading.then(() => {
      showStatus();
      habits.count();
    });
  });
  // Tools are looked up again each turn. `mcp_servers_change` is deliberately not handled: in Pi,
  // handling it declares this extension to be the one that connects MCP servers.
  pi.on("turn_start", () => { catalog.invalidate(); ownAtTurn = ownBash(); });
  pi.on("turn_end", () => toolsets.afterTurn());
  pi.on("session_tree", (_event, context) => toolsets.restore(context));
  pi.on("context_with_system", (event) => {
    const messages = hidden.request(event.messages);
    const note = toolsets.note();
    if (note) return { messages: [...messages, note] as typeof event.messages };
    return messages === event.messages ? undefined : { messages };
  });
  // What is still queued when the run ends was not delivered (an aborted run hands it back to the editor).
  pi.on("agent_end", () => { messages.runEnded(); sandbox.runEnded(); gate.runEnded(); });
  // The model is told where sandboxed commands may write and which sites they may read (sb-10), once the sandbox has started.
  pi.on("before_agent_start", (event) => {
    loadedSkills = skillReads(event.systemPromptOptions?.skills ?? [], home, (options.environment?.(home) ?? environmentFor(home, home)).realpath);
    toolsets.beforeRun();
    // From the start and whatever happens later: its place in a request never moves, so a provider's cached prefix stays.
    if (event.systemPromptOptions?.sections) event.systemPromptOptions.sections.hidden_values = toModel.hidden.note;
    return ready(() => {
    const boundary = ownBash() ? sandbox.boundary() : undefined;
      if (boundary) event.systemPromptOptions.sections.sandbox = toModel.sandbox(boundary.writable, boundary.domains);
      else if (ownBash() && sandbox.closesSecrets()) event.systemPromptOptions.sections.secrets_closed = toModel.secretsClosed;
    });
  });
  // The user writes again: a turn they stopped is over, and the sandbox takes questions over again. A message typed
  // while the model works is queued; it is the next message when it reaches the model.
  pi.on("input", (event) => { messages.input(event as Parameters<typeof messages.input>[0]); showStatus(); });
  pi.on("message_start", (event) => { messages.reached((event as { message?: Parameters<typeof messages.reached>[0] }).message); showStatus(); });
  // The guide, if it is due: Pi awaits this before each request to the model, after the user's message is shown.
  pi.on("context", async (_event, context) => {
    if (context?.hasUI) await ready((session) => session.guide?.(context));
  });
  pi.on("tool_call", (event, context) => {
    current = context;
    // Never a throw or a rejection at Pi, which would show the raw error: an error here blocks the call.
    const cannotJudge = () => ({ block: true as const, reason: text.entry.cannotJudge });
    try {
      // Asking the user is what the question does anyway: this extension's own ask-for-approval tool is not asked about.
      if (event.toolName === APPROVAL_TOOL && approval.own()) return undefined;
      const outside = toolsets.check(event, context);
      if (outside) return outside;
      const unusable = hidden.check(event);
      if (unusable) return unusable;
      // The path of a file tool, as the file Pi opens: what is judged below is what runs.
      const given = givePath(event, context.cwd, (tool) => catalog.identify(tool), environmentAt);
      if (given && "block" in given) return given;
      const judged = given?.judged;
      // The set may have changed while a question waited. A call that goes on gets its hidden values last of all;
      // the gate keeps its own copy of the input, as a log line can be written after the call went on.
      const after = (result: Awaited<ReturnType<typeof gate.check>>) => {
        const stop = result ?? toolsets.check(event, context);
        if (stop) return stop;
        hidden.restore(event);
        return searchOnly(event, context.cwd, { catalog, rules, environment: environmentAt, unseenAllowed: (id) => gate.unseenAllowed(id) }, judged);
      };
      // The gate's own copy, with the path as the judgement reads it.
      const input = structuredClone(event.input);
      if (judged !== undefined) (input as { path: string }).path = judged;
      const result = ready((session) => gate.check({ toolName: event.toolName, input, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId }, context, session));
      return result instanceof Promise ? result.then(after).catch(cannotJudge) : after(result);
    } catch {
      return cannotJudge();
    }
  });
  // How the call ran, for the log: only queued, never its output, and Pi's result stays as it is.
  pi.on("tool_result", (event) => {
    try { gate.finished(event.toolCallId, event.isError === true, event.toolName === "bash" ? sandbox.ran(event.toolCallId) : undefined); } catch { /* a log that fails affects nothing but the log */ }
    return undefined;
  });
  pi.on("session_shutdown", async () => {
    releaseSubagents();
    releaseTyping();
    // Let the log write its last lines; two seconds at most. Answers are saved when given.
    // A look at a tool's code that is still running stops, and is kept as stopped.
    // An answer still waiting for the model's judgement is written now, without it.
    gate.writeWaiting();
    await Promise.race([Promise.all([log.flush(), looks?.then((loaded) => loaded.shutdown()), sandbox.stop()]), new Promise((done) => setTimeout(done, 2000).unref())]);
  });

  pi.registerCommand("permissions", {
    description: text.entry.commandDescription,
    getArgumentCompletions: completions,
    handler: async (args, context) => {
      current = context;
      const session = await ready((now) => now);
      // Opened before the first message: the guide first, as it would have come then.
      if (!args.trim() && context.hasUI) await session.guide?.(context);
      const dependencies = pageDependencies(session);
      const open = async (target: unknown, start?: "tools" | "log" | "delegate") => {
        onPage = context;
        try { await (await pages()).openPermissions(target as PageContext, dependencies, start); }
        catch { context.ui.notify(statusText(rules.current(), log.summary())); }
        finally { onPage = undefined; }
      };
      const describeDelegate = async () => (await (await import("./pages/delegate.ts")).describeDelegate({ rules, spent: () => delegate.spent() })).lines.join("\n");
      await runCommand(args, context, { rules, log, home, temporary: () => (temporaryDirs ??= temporary()), layout, open, describeDelegate });
      showStatus();
      habits.count();
    },
  });


  return {
    /** Whether this session's files are read and its sandbox started: for tests, which then need not count turns. */
    loaded: () => loaded !== undefined,
    gate, rules, log, catalog, delegate, sandbox, /** Resolves when the answers have been counted after the last one. */ counted: () => habits.counted(),
    /** For tests: resolves when no look at a tool's code is running and what came of it is counted. */
    investigations: { settled: async () => { if (looks) await (await looks).settled(); await habits.counted(); }, deciding: () => loadedLooks?.waiting().map((item) => item.tool) ?? [] },
  };
}

export default function permissions(pi: ExtensionAPI): void {
  createPermissions(pi);
}
