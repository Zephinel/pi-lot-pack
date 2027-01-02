import type { DispatchContext } from "./notifier-types.ts";
import { words } from "./copy.ts";
import {
  createCommandSurface,
  renderCommandUsage,
  type CommandSurfaceOption,
} from "./command-surface.ts";
import {
  configPath,
  debugLog,
  formatNotifierStatus,
  loadConfigOrDefault,
  notifierEnabledStatus,
  rememberDeclared,
  setNotifierEnabled,
  terminalHere,
  toggleNotifierEnabled,
} from "./notifier-config.ts";
import { dispatch } from "./dispatch.ts";
import { watchFocus, type Focus } from "./focus.ts";
import { createRegistry, isBuiltinEvent, type Delivery, type EventId, type Registry } from "./events.ts";
import { isRecord } from "./notifier-utils.ts";
import { type Adapter, type AdapterProblem, extensionAdapters, fill, matches, shaped, userAdapters } from "./adapters.ts";
import { editLocal, isNamed, loadedExtensions, readLocal } from "./connect.ts";
import { soundLabel, type Tone } from "./sounds.ts";
import { DECLARE, DIALOG, HELLO, NOTIFY, readDeclare, readDialog, readNotify, VERSION, type Declaration } from "./protocol.ts";
import { registerCommand as registerOwnCommand } from "../shared/command.ts";

const PI_NOTIFIER_COMMAND_OPTIONS: readonly CommandSurfaceOption[] = [
  {
    value: "status",
    description: words.commands.status,
  },
  {
    value: "enable",
    description: words.commands.enable,
    aliases: ["on"],
  },
  {
    value: "disable",
    description: words.commands.disable,
    aliases: ["off"],
  },
  {
    value: "toggle",
    description: words.commands.toggle,
  },
];

const PI_NOTIFIER_COMMAND_SURFACE = createCommandSurface({
  description: words.commandHelp,
  argumentHint: "status | enable | disable | toggle",
  options: PI_NOTIFIER_COMMAND_OPTIONS,
  usage: renderCommandUsage({
    commandName: "notifier",
    options: PI_NOTIFIER_COMMAND_OPTIONS,
  }),
});

type RuntimeContext = {
  currentPrompt: string;
  currentProjectName: string;
  currentSessionTitle: string;
  currentModel: string;
  currentProvider: string;
  currentCwd: string;
  agentStartAt: number;
  /**
   * The session has a UI (Pi's `ctx.hasUI` at `session_start`): someone can see it. A session without one, such as one
   * started with `-p` or a session another extension runs in the background, sends nothing: nobody waits on it, and
   * each would sound as if Pi had finished.
   */
  watched: boolean;
  /** Told when an event's sound started playing in this session. */
  played?: (event: EventId, tone: Tone) => void;
  /** Told whether each way to tell the user started, and its program. */
  started?: (delivery: Delivery, ok: boolean, program: string) => void;
  /** Whether the Pi window is in front, as the terminal said. */
  inFront?: () => boolean;
};

function createRuntimeContext(): RuntimeContext {
  return {
    currentPrompt: "",
    currentProjectName: "",
    currentSessionTitle: "",
    currentModel: "",
    currentProvider: "",
    currentCwd: process.cwd(),
    agentStartAt: 0,
    watched: false,
  };
}

function runtimeDurationMs(runtimeContext: RuntimeContext): number | undefined {
  return runtimeContext.agentStartAt
    ? Date.now() - runtimeContext.agentStartAt
    : undefined;
}

function runtimeDispatchContext(
  runtimeContext: RuntimeContext,
): Partial<DispatchContext> {
  return {
    prompt: runtimeContext.currentPrompt,
    projectName: runtimeContext.currentProjectName,
    sessionTitle: runtimeContext.currentSessionTitle,
    model: runtimeContext.currentModel,
    provider: runtimeContext.currentProvider,
    cwd: runtimeContext.currentCwd,
    durationMs: runtimeDurationMs(runtimeContext),
  };
}

function dispatchFromRuntime(
  runtimeContext: RuntimeContext,
  event: EventId,
  partial: Partial<DispatchContext> = {},
): void {
  if (!runtimeContext.watched) {
    debugLog(loadConfigOrDefault(), "not sent: the session has no UI", event);
    return;
  }
  dispatch(event, {
    ...runtimeDispatchContext(runtimeContext),
    ...partial,
  }, (tone) => runtimeContext.played?.(event, tone), (delivery, ok, program) => runtimeContext.started?.(delivery, ok, program), runtimeContext.inFront?.() === true);
}

function notifyCommandError(ctx: any): void {
  ctx?.ui?.notify?.(words.notSaved(configPath()), "warning");
}

function notifyCommandResult(ctx: any, action: () => boolean): void {
  try {
    ctx?.ui?.notify?.(formatNotifierStatus(action()), "info");
  } catch {
    notifyCommandError(ctx);
  }
}

/** The extensions this session loaded, as Pi lists them now; `undefined` where Pi cannot say. */
function extensionsOf(pi: any) {
  try {
    if (typeof pi?.getCommands !== "function") return undefined;
    return loadedExtensions(pi.getCommands() ?? [], pi?.getAllTools?.() ?? []);
  } catch {
    return undefined;
  }
}

function registerNotifierCommand(pi: any, registry: Registry): void {
  const config = loadConfigOrDefault();

  if (typeof pi?.registerCommand !== "function") {
    debugLog(
      config,
      "pi.registerCommand not available; /notifier command disabled",
    );

    return;
  }

  const registerCommand = (name: string, command: Record<string, unknown>) => {
    try {
      registerOwnCommand(pi, "notifier", name, command as never);
    } catch (error) {
      debugLog(config, "pi.registerCommand failed", {
        name,
        error: String(error),
      });
    }
  };

  registerCommand("notifier", {
    description: PI_NOTIFIER_COMMAND_SURFACE.description,
    argumentHint: PI_NOTIFIER_COMMAND_SURFACE.argumentHint,
    getArgumentCompletions: PI_NOTIFIER_COMMAND_SURFACE.getArgumentCompletions,
    handler: async (args: unknown, ctx: any) => {
      const action = String(args ?? "")
        .trim()
        .toLowerCase();

      // Loaded when opened: sending notifications needs none of the page's UI modules.
      if (action === "" && ctx?.hasUI) {
        try {
          const { openNotifications } = await import("./pages.ts");
          await openNotifications(ctx, registry, { extensions: () => extensionsOf(pi) });
        } catch (error) {
          debugLog(loadConfigOrDefault(), "page not opened", String(error));
          ctx?.ui?.notify?.(words.pageNotOpened(configPath()), "warning");
        }
        return;
      }

      if (action === "enable" || action === "on") {
        notifyCommandResult(ctx, () => setNotifierEnabled(true));
        return;
      }

      if (action === "disable" || action === "off") {
        notifyCommandResult(ctx, () => setNotifierEnabled(false));
        return;
      }

      if (action === "toggle") {
        notifyCommandResult(ctx, toggleNotifierEnabled);
        return;
      }

      if (action === "" || action === "status") {
        notifyCommandResult(ctx, notifierEnabledStatus);
        return;
      }

      ctx?.ui?.notify?.(
        PI_NOTIFIER_COMMAND_SURFACE.unknownArgumentUsage(args),
        "warning",
      );
    },
  });
}

function updateRuntimeContext(
  runtimeContext: RuntimeContext,
  pi: any,
  payload?: unknown,
): void {
  if (isRecord(payload)) {
    if (typeof payload.prompt === "string") {
      runtimeContext.currentPrompt = payload.prompt;
    }
    if (typeof payload.projectName === "string") {
      runtimeContext.currentProjectName = payload.projectName;
    }
    if (typeof payload.sessionTitle === "string") {
      runtimeContext.currentSessionTitle = payload.sessionTitle;
    }
    if (typeof payload.cwd === "string") {
      runtimeContext.currentCwd = payload.cwd;
    }
  }

  try {
    const modelInfo = pi?.getModel?.();
    if (typeof modelInfo === "string") {
      runtimeContext.currentModel = modelInfo;
    } else if (isRecord(modelInfo)) {
      runtimeContext.currentModel = String(
        modelInfo.model ?? modelInfo.name ?? runtimeContext.currentModel ?? "",
      );
      runtimeContext.currentProvider = String(
        modelInfo.provider ?? runtimeContext.currentProvider ?? "",
      );
    }
  } catch {
    // getModel is optional across Pi versions.
  }
}

function onAgentStart(
  runtimeContext: RuntimeContext,
  pi: any,
  payload: unknown,
): void {
  runtimeContext.agentStartAt = Date.now();
  updateRuntimeContext(runtimeContext, pi, payload);
}

/** How a run ended, from its last answer: Pi's `agent_end` carries the messages and nothing else. */
export function runOutcome(payload: unknown): { kind: "complete" | "error" | "aborted" } {
  const messages = isRecord(payload) && Array.isArray(payload.messages) ? payload.messages : [];
  const last = [...messages].reverse().find((message) => isRecord(message) && message.role === "assistant");
  if (isRecord(last) && last.stopReason === "aborted") return { kind: "aborted" };
  // Its `errorMessage` is not read: a provider's error can hold an address with a key, and a notification is not hidden.
  if (isRecord(last) && last.stopReason === "error") return { kind: "error" };
  return { kind: "complete" };
}

/**
 * The run is over: no retry, compaction or queued message follows (Pi's `agent_settled`). `outcome` is that of the
 * last `agent_end`; an error Pi retried is not told, only how the last try ended.
 */
function onSettled(
  runtimeContext: RuntimeContext,
  outcome: ReturnType<typeof runOutcome>,
  aborted: boolean,
): void {
  // Who pressed Escape is at the screen.
  if (aborted || outcome.kind === "aborted") return;
  if (outcome.kind === "error") {
    dispatchFromRuntime(runtimeContext, "error", { message: words.fallback.error });
    return;
  }

  dispatchFromRuntime(runtimeContext, "complete", {
    message: words.fallback.complete,
  });
}

/** Where the terminal's reports come in and where it is asked for them; a test gives its own. */
type Terminal = {
  input(): Parameters<typeof watchFocus>[0];
  write(text: string): unknown;
  /** Told when the process ends without its session ending (a crash): the shell after it gets no reports. */
  atExit(end: () => void): () => void;
};
/** A terminal that cannot be written to any more asks nothing: that is no reason to stop Pi's work. */
const processTerminal: Terminal = {
  input: () => process.stdin,
  write: (text) => { try { process.stdout.write(text); } catch { /* nothing to ask */ } },
  atExit: (end) => { process.once("exit", end); return () => { process.off("exit", end); }; },
};

export default function piNotifier(pi: any, terminal: Terminal = processTerminal): void {
  const config = loadConfigOrDefault();
  const runtimeContext = createRuntimeContext();
  const registry = createRegistry();
  /**
   * How many dialogs extensions said are their own, opened or about to be, by who said it: while there is one, a dialog
   * is not sent as a question. Each `open: true` is closed by an `open: false` of the same sender, so that one that
   * closes what it never opened takes nothing from another; a run's end closes those left open. Messages of the
   * protocol share one sender: the bus does not say who sent them. Each adapter is one.
   */
  const dialogsTaken = new Map<string, number>();
  const taken = () => [...dialogsTaken.values()].some((count) => count > 0);

  updateRuntimeContext(runtimeContext, pi);
  registerNotifierCommand(pi, registry);

  let eventBus: any = null;
  try {
    eventBus = pi?.events;
  } catch {
    debugLog(config, "pi.events not available");
  }

  const nameOf = (event: EventId): string => (isBuiltinEvent(event) ? words.events[event].name : registry.custom.get(event)?.name ?? event);

  /** How the last try of the run ended; told when the run is settled. A retry starts the run again, not its time. */
  let ended: ReturnType<typeof runOutcome> | undefined;
  /** Asked in Ghostty only: the one terminal that says when another app is in front (`focus.ts`). */
  let focus: Focus | undefined;
  let notAtExit = (): void => undefined;
  const endFocus = () => { notAtExit(); focus?.stop(); focus = undefined; };
  runtimeContext.inFront = () => focus?.inFront() === true;
  pi?.on?.("agent_start", (payload: unknown) => {
    focus?.ask();
    if (runtimeContext.agentStartAt === 0) onAgentStart(runtimeContext, pi, payload);
    else updateRuntimeContext(runtimeContext, pi, payload);
  });
  pi?.on?.("agent_end", (payload: unknown) => {
    dialogsTaken.clear();
    updateRuntimeContext(runtimeContext, pi, payload);
    ended = runOutcome(payload);
  });
  pi?.on?.("agent_settled", (payload: unknown) => {
    const outcome = ended ?? { kind: "complete" as const };
    ended = undefined;
    onSettled(runtimeContext, outcome, isRecord(payload) && payload.aborted === true);
    runtimeContext.agentStartAt = 0;
  });
  // A dialog that waits for the user while the model runs is a question, unless the extension that opened it said it
  // is its own. One the user opened (a settings page) is shown while Pi is idle.
  pi?.on?.("ui_prompt_start", (payload: unknown, ctx: any) => {
    if (ctx?.isIdle?.() !== false) return;
    if (taken()) {
      debugLog(loadConfigOrDefault(), "question skipped: the dialog is an extension's own");
      return;
    }
    // Its title is not sent: an extension may put a whole command in it, with a key, and a notification is not hidden.
    dispatchFromRuntime(runtimeContext, "question", { message: words.fallback.question });
  });
  /** Where a notice is shown in this session: Pi's UI, when it has one. */
  let shownTo: { notify?(message: string, type?: string): void } | undefined;
  pi?.on?.("session_start", (_payload: unknown, ctx: any) => {
    runtimeContext.watched = ctx?.hasUI === true;
    shownTo = ctx?.hasUI === true ? ctx.ui : undefined;
    endFocus();
    // Not in tmux, even where it keeps Ghostty's name: what it reports was not measured, and a pane behind would count as in front.
    if (ctx?.hasUI === true && terminalHere() === "ghostty" && !process.env.TMUX) {
      focus = watchFocus(terminal.input(), terminal.write, ctx.ui);
      notAtExit = terminal.atExit(endFocus);
      focus.ask();
    }
    runtimeContext.agentStartAt = 0;
    dialogsTaken.clear();
    hearExtensions();
    eventBus?.emit?.(HELLO, { v: VERSION });
  });

  /** Takes what a declaration may add, and says what it took and what it dropped. */
  const declare = (payload: unknown): Declaration | undefined => {
    const declared = readDeclare(payload, registry);
    if (!declared) return undefined;
    for (const event of declared.standard) registry.senders.set(event, new Set([...(registry.senders.get(event) ?? []), declared.source]));
    for (const event of declared.custom) registry.custom.set(event.id, event);
    try {
      rememberDeclared(declared.custom);
    } catch (error) {
      debugLog(loadConfigOrDefault(), "declaration not saved", String(error));
    }
    return declared;
  };
  const onDeclare = (payload: unknown) => {
    const declared = declare(payload);
    // What was sent is not written down: it may hold anything, and the log is a file.
    if (!declared) { registry.ignored += 1; debugLog(loadConfigOrDefault(), "declaration ignored: not version 1 of the protocol"); }
    else registry.spoke.add(declared.source);
    if (!declared) return;
    if (declared.dropped.length) debugLog(loadConfigOrDefault(), "declaration: dropped", declared.dropped.map((entry) => words.adapters.droppedEntry({ section: "events", ...entry })));
  };
  const onNotify = (payload: unknown) => {
    const notice = readNotify(payload, registry);
    if (!notice) {
      registry.ignored += 1;
      debugLog(loadConfigOrDefault(), "notification ignored: not version 1, or an event not declared in this session");
      return;
    }
    dispatchFromRuntime(runtimeContext, notice.event, { name: nameOf(notice.event), title: notice.title, message: notice.message });
  };
  const onDialog = (payload: unknown, sender = "") => {
    const open = readDialog(payload);
    if (open !== undefined) dialogsTaken.set(sender, Math.max(0, (dialogsTaken.get(sender) ?? 0) + (open ? 1 : -1)));
  };
  // Asked to stop, or the terminal goes on sending reports to the shell after Pi.
  pi?.on?.("session_shutdown", endFocus);
  eventBus?.on?.(DECLARE, onDeclare);
  eventBus?.on?.(NOTIFY, onNotify);
  eventBus?.on?.(DIALOG, (payload: unknown) => onDialog(payload));

  // An extension that does not speak the protocol is heard through its adapter (`adapters.ts`): what it declares and
  // sends goes the same way as a message of the protocol.
  /**
   * The first time an adapter of the user's matches an event on this computer, the user is told that it works. Each
   * source is looked up on disk once per session: an event that comes often reads nothing more.
   */
  const toldHere = new Set<string>();
  const works = (source: string, event: EventId) => {
    if (!shownTo || toldHere.has(source)) return;
    toldHere.add(source);
    try {
      if (readLocal().announced.includes(source)) return;
      editLocal((local) => { local.announced = [...new Set([...local.announced, source])]; });
      shownTo.notify?.(words.connect.works(source, nameOf(event)), "info");
    } catch (error) {
      debugLog(loadConfigOrDefault(), "adapter works: not told", String(error));
    }
  };
  // What did not start is kept until it works again, for the settings page to say.
  runtimeContext.started = (delivery, ok, program) => {
    if (ok) registry.failed.delete(delivery);
    else registry.failed.set(delivery, { program, at: Date.now() });
  };
  // The user's are read now; those the extensions bring, when the first session starts, as Pi has loaded every extension
  // by then. What an extension sends before that is not heard through the adapter it brings.
  const handlers = { declare, onNotify, onDialog, works };
  if (eventBus?.on) listenThroughAdapters(eventBus, registry, handlers, userAdapters);
  let extensionsHeard = false;
  const hearExtensions = () => {
    if (extensionsHeard || !eventBus?.on) return;
    extensionsHeard = true;
    const loaded = extensionsOf(pi) ?? [];
    const { sameAs } = readLocal();
    listenThroughAdapters(eventBus, registry, handlers, () => {
      const brought = extensionAdapters(loaded);
      // A file of the user's for that extension takes its place, also when it cannot be read: it was meant to.
      const free = (name: string, events: readonly string[]) => {
        const own = registry.adapters.findIndex((adapter) => adapter.origin === "yours" && (adapter.name === name || loaded.some((one) => isNamed(one, name) && (isNamed(one, adapter.name) || sameAs[one.name] === adapter.name))));
        if (own < 0) return true;
        registry.adapters[own] = { ...registry.adapters[own]!, replaces: events };
        return false;
      };
      return {
        adapters: brought.adapters.filter((adapter) => free(adapter.source, adapter.events.map((event) => event.id))),
        problems: brought.problems.filter((problem) => free(problem.name, [])),
      };
    });
  };

  /**
   * The first sound that plays on this computer is explained once, so that the user knows what it means. Only when
   * Pi finishes or stops with an error: then nothing covers the chat, while a question's dialog may cover it.
   */
  let explained = false;
  runtimeContext.played = (event, tone) => {
    if (explained || typeof shownTo?.notify !== "function" || (event !== "complete" && event !== "error")) return;
    // Said first, then recorded: a notice that could not be shown is not recorded as said, and is tried again. A record
    // that could not be written only means that it is said again in another Pi.
    try {
      if (readLocal().soundExplained) { explained = true; return; }
      shownTo.notify(words.firstSound(soundLabel(tone), words.events[event].when), "info");
      explained = true;
    } catch (error) {
      debugLog(loadConfigOrDefault(), "first sound: not explained", String(error));
      return;
    }
    try {
      editLocal((local) => { local.soundExplained = true; });
    } catch (error) {
      debugLog(loadConfigOrDefault(), "first sound: explained, not recorded", String(error));
    }
  };

  debugLog(config, "loaded", {
    configPath: configPath(),
    notificationSystem: config.notificationSystem,
  });
}

/**
 * Declares each adapter's events and listens to its extension's events. Only an entry the declaration took listens: one
 * it dropped (a custom event without a name, of another extension, one too many) is left out here too, so that it
 * cannot take an event from the entries after it. Of the entries on one event of the bus, the first whose fields match
 * sends its notification, and the first dialog entry that matches opens or closes a dialog of this adapter's own.
 */
function listenThroughAdapters(
  bus: { on(channel: string, handler: (data: unknown) => void): unknown },
  registry: Registry,
  handlers: { declare(payload: unknown): Declaration | undefined; onNotify(payload: unknown): void; onDialog(payload: unknown, sender: string): void; works(source: string, event: EventId): void },
  read: () => { adapters: Adapter[]; problems: AdapterProblem[] },
): void {
  let loaded: ReturnType<typeof read>;
  try {
    loaded = read();
  } catch (error) {
    debugLog(loadConfigOrDefault(), "adapters not read", String(error));
    return;
  }
  // What is written down is fixed text and places, never what a file holds.
  for (const problem of loaded.problems) {
    const why = words.adapters.issue(problem.why);
    registry.adapters.push({ name: problem.name, origin: problem.origin, file: problem.file, problem: why, dropped: [] });
    debugLog(loadConfigOrDefault(), `adapter ${problem.name} not used`, why);
  }
  for (const adapter of loaded.adapters) {
    // Each entry is declared at its own place, with the name and when its id was first given: so a place the
    // declaration drops is the entry's own.
    const named = (id: string, key: "name" | "when") => adapter.events.find((event) => event.id === id && event[key] !== undefined)?.[key];
    const declaration = handlers.declare({ v: VERSION, source: adapter.source, events: adapter.events.map((event) => ({ id: event.id, name: named(event.id, "name"), when: named(event.id, "when") })) });
    // The declaration names an entry by its place among those read; the file's place is the entry's own.
    const left = declaration?.dropped.map(({ at, kind, limit }) => ({ section: "events" as const, at: adapter.events[at]!.at, kind, ...(limit === undefined ? {} : { limit }) })) ?? [];
    const kept = adapter.events.filter((event) => !left.some(({ at }) => at === event.at));
    const dropped = [...adapter.dropped, ...left].map((entry) => words.adapters.droppedEntry(entry));
    registry.adapters.push({ name: adapter.source, origin: adapter.origin, file: adapter.file, dropped });
    if (dropped.length) debugLog(loadConfigOrDefault(), `adapter ${adapter.source}: dropped`, dropped);
    const channels = new Set([...kept.map((event) => event.on), ...adapter.dialogs.map((dialog) => dialog.on)]);
    for (const channel of channels) {
      const events = kept.filter((event) => event.on === channel);
      const dialogs = adapter.dialogs.filter((dialog) => dialog.on === channel);
      bus.on(channel, (data: unknown) => {
        const event = events.find((one) => matches(one.match, data));
        const dialog = dialogs.find((one) => matches(one.match, data));
        // Heard is an event of the form the adapter was written for; one without the fields its entries look at says that
        // the extension changed what it sends, and is told apart.
        const known = [...events, ...dialogs].some((one) => shaped(one.match, data));
        if (known) registry.heard.set(adapter.source, Date.now());
        else if (!registry.unmatched.has(adapter.source)) registry.unmatched.set(adapter.source, Date.now());
        if (event) {
          handlers.onNotify({ v: VERSION, event: event.id, title: fill(event.title, data), message: fill(event.message, data) });
          if (adapter.origin === "yours") handlers.works(adapter.source, event.id);
        }
        if (dialog) handlers.onDialog({ v: VERSION, open: dialog.open }, `adapter:${adapter.source}`);
      });
    }
  }
}
