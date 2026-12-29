/**
 * Tool sets: which tools the model may use, and how far `bash` goes. An extension of its own. Installed with the
 * permission extension, the two work together through the session's slots (`../shared/capabilities.ts`), not by
 * importing each other: this one lends its check, which the permission extension runs before its question and again
 * after an answer, what commands are limited to, which its sandbox holds them to, and how to show the status line again;
 * it borrows whether commands run in that sandbox, the tools that are its own way to ask the user, and reading tools'
 * code. Alone, it does without them.
 *
 * A set never takes a tool out of Pi's active tools: Pi keeps those in the session and brings them back, so that what was
 * taken out would have to be put back on every way out of a set. `check` refuses what is outside the set, also what
 * another tool calls, and is what holds. So that the model does not try, a tool of this extension's own, never offered to
 * the model, tells Pi which active tools to hide: Pi then leaves them out of each request's declarations and out of its
 * list of tools and its rules together, so that what the prompt names and what the model can call agree. The set in force
 * is worked out from the session's branch and `--toolset` each time one is opened or moved in.
 */
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { ContextWithSystemEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { holds, limits, nextSet, NORMAL, NORMAL_NAME, PURE_PI_NAME, sameChoices, type ToolSet } from "../../src/toolsets/model.ts";
import type { onlyReads as OnlyReadsFn } from "../../src/toolsets/read-only.ts";
import { readSets, TOOLSET_CYCLE_KEY, TOOLSET_FLAG, toolsetCompletions, toolsetsFile, writeSet } from "../../src/toolsets/store.ts";
import { capability, lend, LOADOUT_TOOL, removeFolders, type ToolCallBlock, type ToolCallEvent } from "../shared/capabilities.ts";
import { registerCommand } from "../shared/command.ts";
import { packageFolder } from "../shared/folder.ts";
import { requireInSubagents } from "../shared/subagents.ts";
import { words } from "./copy.ts";
import { pureArguments, replaceProcess } from "./restart.ts";

let onlyReadsFn: typeof OnlyReadsFn | undefined;
let loadingOnlyReads: Promise<void> | undefined;
export function preloadReadOnly(): Promise<void> {
  return (loadingOnlyReads ??= import("../../src/toolsets/read-only.ts").then((mod) => { onlyReadsFn = mod.onlyReads; }));
}

/** The source of this extension's own dialogs on Pi's event bus: `toolsets:dialog`. */
const SOURCE = "toolsets";
/** The section of the system prompt that tells the model of the set. */
const SECTION = "tool_set";
/** A request's messages, as Pi hands them to extensions. */
type Messages = ContextWithSystemEvent["messages"];
/** The tools of a session, as Pi hands them to a tool that may hide some. */
interface Loadout { readonly declared: readonly { name: string }[] }
export const STATUS_KEY = "toolset";
/** Super Footer's public messages, by name: it says hello, and is told of a status that shows only now and then. */
const FOOTER_HELLO = "super-footer:hello";
const FOOTER_STATUS = "super-footer:status";
export const ENTRY_TYPE = "toolset";
export const FLAG = TOOLSET_FLAG;
export const CYCLE_KEY = TOOLSET_CYCLE_KEY;

/** This process, in the entry of a switch by hand: the same after /reload, /new and /fork, another once Pi was quit. */
const PROCESS = Symbol.for("pi-lot-pack:toolsets-process");
const thisProcess = (): string => ((globalThis as { [PROCESS]?: string })[PROCESS] ??= randomUUID());

/** What an entry keeps: the set, and in which process the user switched to it; without one, it was not by hand. */
interface Kept { set?: ToolSet; process?: string }

export interface ToolsetOptions {
  /** The package's folder, which holds `toolsets.json`. Default: `<agent dir>/pi-lot-pack`. */
  runtimeDir?: string;
  home?: string;
  /** Where Pure Pi keeps its sessions. Default: `pure-pi-sessions` beside the package's folder. */
  sessions?: string;
  /** Replaces the process as it exits; a test sets its own. */
  replace?: (args: readonly string[]) => void;
}

export function createToolsets(pi: ExtensionAPI, options: ToolsetOptions = {}) {
  const runtimeDir = options.runtimeDir ?? packageFolder();
  const file = toolsetsFile(runtimeDir);
  const home = options.home ?? homedir();
  const sessions = options.sessions ?? join(dirname(runtimeDir), "pure-pi-sessions");
  let current: ToolSet = NORMAL;
  let context: ExtensionContext | undefined;
  /** The session this instance serves, whose slots it lends to and borrows from. */
  let session: object | undefined;
  /** Whether a read-only command would run inside a sandbox now; without the permission extension, never. */
  const sandboxed = () => capability(session, "sandboxed")?.() === true;
  /** Whether there is a sandbox to speak of here, on or off. */
  const hasSandbox = () => capability(session, "sandboxed") !== undefined;
  /** Tools a set does not speak about: the permission extension's own way to ask the user. */
  const internal = () => capability(session, "internalTools")?.() ?? [];
  /** The sets this branch of the session was given, oldest first. */
  const kept = (): Kept[] => (context?.sessionManager.getBranch() ?? []).flatMap((entry) => (entry.type === "custom" && entry.customType === ENTRY_TYPE ? [(entry.data ?? {}) as Kept] : []));

  const showStatus = () => {
    if (!context?.hasUI) return;
    const on = limits(current);
    try { context.ui.setStatus(STATUS_KEY, on ? words.status(current.name, current.bash === "read-only" && !sandboxed(), hasSandbox()) : undefined); } catch { /* no status line in this mode */ }
  };

  // `normal` shows no status. A footer that asks is told of it, so that the user can place it before a set shows one.
  pi.events.on(FOOTER_HELLO, () => pi.events.emit(FOOTER_STATUS, { v: 1, key: STATUS_KEY, sample: words.status("read-only", false, false) }));

  /**
   * The set of this name as the file has it now, or none. `known`: a set the session has; where the file cannot say what the
   * set of that name is, it stays as it is, or the preset would stand in for it and allow more.
   */
  function asSaved(name: string, known: ToolSet): ToolSet | undefined {
    if (name === NORMAL_NAME) return NORMAL;
    const { sets, problem } = readSets(file);
    if (name === known.name && (problem === "file" || problem?.includes(name))) return known;
    return sets.find((set) => set.name === name);
  }

  /**
   * Makes active the tool that hides the others, and what the set names and Pi has off, such as `grep`. A tool the set
   * named stays on after: what turned it on last is not known.
   */
  function activate(): void {
    const named = limits(current) && current.tools !== "all" ? current.tools : [];
    const active = pi.getActiveTools();
    const all = pi.getAllTools().map((tool) => tool.name);
    const off = [LOADOUT_TOOL, ...named].filter((tool) => all.includes(tool) && !active.includes(tool));
    if (off.length) pi.setActiveTools([...active, ...off]);
  }

  const keep = (entry: Kept) => { try { pi.appendEntry(ENTRY_TYPE, entry); } catch { /* this session only */ } };

  /** The user's own choice: from here on, this branch does not take `--toolset`. */
  function use(set: ToolSet): void {
    current = set;
    activate();
    keep({ set, process: thisProcess() });
    showStatus();
  }

  /** Pure Pi: the session ends once the agent is idle, and the process becomes a Pi without extensions. */
  function restartPure(on: ExtensionContext): void {
    if (on.mode !== "tui") { on.ui.notify(words.purePi.noScreen, "warning"); return; }
    const model = on.model ? `${on.model.provider}/${on.model.id}` : undefined;
    let thinking: string | undefined;
    try { thinking = pi.getThinkingLevel(); } catch { /* the default */ }
    const args = pureArguments(model, thinking, sessions);
    process.once("exit", () => {
      removeFolders();
      (options.replace ?? ((given) => replaceProcess(given, words.purePi.failed)))(args);
    });
    on.shutdown();
  }

  /** Switches by name; false when there is none. */
  function switchTo(name: string, on: ExtensionContext): boolean {
    if (name === PURE_PI_NAME) { restartPure(on); return true; }
    const set = asSaved(name, current);
    if (!set) return false;
    use(set);
    on.ui.notify(set.name === NORMAL_NAME ? words.switchedNormal : words.switched(set.name), "info");
    return true;
  }

  const tell = (on: ExtensionContext) => {
    const { problem } = readSets(file);
    if (problem === "file") on.ui.notify(words.fileProblem(file), "warning");
    else if (problem) on.ui.notify(words.setsProblem(problem), "warning");
  };

  pi.registerFlag?.(FLAG, { type: "string", description: words.flagHelp });

  registerCommand(pi, SOURCE, "toolset", {
    description: words.commandHelp,
    // A whole name offers nothing: with a list open, Pi's editor takes Enter to fill in the choice, not to run the command.
    getArgumentCompletions: toolsetCompletions(file),
    handler: async (args: string, on: ExtensionContext) => {
      const name = args.trim();
      tell(on);
      if (name) {
        if (!switchTo(name, on)) on.ui.notify(words.noSuchSet(name, [NORMAL_NAME, ...readSets(file).sets.map((set) => set.name), PURE_PI_NAME]), "warning");
        return;
      }
      if (!on.hasUI) { on.ui.notify(words.switched(current.name), "info"); return; }
      try {
        const { openToolsets } = await import("./pages.ts");
        await openToolsets(on as never, {
          sets: () => readSets(file).sets,
          active: () => current.name,
          sandboxed, hasSandbox,
          canLook: () => capability(session, "codeReader") !== undefined,
          use: (picked) => { switchTo(picked, on); return "leave"; },
          save: async (set) => {
            // Not saved, not used: the session has no choices of its own that the file does not.
            try { writeSet(file, set.name, set); } catch { return false; }
            if (current.name === set.name) use(set);
            return true;
          },
          remove: async (name) => {
            try { writeSet(file, name, undefined); } catch { return false; }
            if (current.name === name) use(readSets(file).sets.find((set) => set.name === name) ?? NORMAL);
            return true;
          },
          tools: async () => {
            const reader = capability(session, "codeReader");
            const [found, lookable] = reader ? await Promise.all([reader.all(), reader.lookable()]) : [[], []];
            return pi.getAllTools().filter((tool) => tool.name !== "bash" && tool.name !== LOADOUT_TOOL && !internal().includes(tool.name)).map((tool) => {
              const look = found.find((item) => item.tool === tool.name);
              const source = tool.sourceInfo?.source;
              return { name: tool.name, ...(source && source !== "builtin" ? { source } : {}), lookable: lookable.includes(tool.name), ...((tool as { annotations?: { readOnlyHint?: boolean } }).annotations?.readOnlyHint ? { readOnlyHint: true } : {}), ...(look ? { look, current: look.current } : {}) };
            });
          },
          // The page's context is `on` with the page's own `ui` (`hold`), so what the look says shows in the page.
          look: async (tools, page) => { await capability(session, "codeReader")?.start(page, tools); },
        });
      } catch { on.ui.notify(words.switched(current.name), "info"); }
    },
  });

  // A key that goes round, and the keys the user gave: read as extensions load, so a new one applies after /reload.
  pi.registerShortcut(CYCLE_KEY as never, { description: words.commandHelp, handler: async (on) => { const next = nextSet(readSets(file).sets, current.name); switchTo(next.name, on as ExtensionContext); } });
  for (const set of readSets(file).sets) {
    if (set.key) pi.registerShortcut(set.key as never, { description: words.switched(set.name), handler: async (on) => { switchTo(set.name, on as ExtensionContext); } });
  }

  /**
   * At the start of a session, and when the user moves in the session's tree: the set `--toolset` names, until the user
   * switches on this branch; else the one the branch last had, as it is saved now, or as it was if it is gone. Only
   * looks: an entry here would be a change to a session the user only opened.
   */
  function restore(on: ExtensionContext, starting = false): void {
    context = on;
    const sets = kept();
    const last = sets.at(-1)?.set ?? NORMAL;
    const flag = pi.getFlag(FLAG);
    const asked = typeof flag === "string" && flag !== "" ? asSaved(flag, last) : undefined;
    if (starting && typeof flag === "string" && flag !== "" && !asked) on.ui.notify(words.flagUnknown(flag), "warning");
    if (asked && !sets.some((entry) => entry.process === thisProcess())) current = asked;
    else {
      const now = asSaved(last.name, last);
      if (!now) on.ui.notify(words.setGone(last.name), "warning");
      current = now ?? last;
    }
    activate();
    if (on.hasUI) tell(on);
    showStatus();
  }

  /** Before each run: the set in force is kept in the session, for a resume without `--toolset` and for a subagent that starts from a copy. */
  function begin(): void {
    const last = kept().at(-1)?.set ?? NORMAL;
    // As another window may have changed it.
    current = asSaved(current.name, current) ?? current;
    activate();
    if (last.name !== current.name || !sameChoices(last, current)) keep({ set: current });
    showStatus();
  }

  /**
   * What the model is told, at the start of each request and never kept in the session. It is made from
   * the set in force each time, as `@narumitw/pi-plan-mode` checks its mode on each request: nothing keeps track of what
   * the model has heard, so a switch during a run, a change on the page, /reload, a retry or a summary cannot leave it wrong.
   * While the set and the tools active in Pi stay, so does the start, and a provider has the request before in its cache.
   * At the end it would move each time, and Anthropic, whose last cache point is there, would cache none of the conversation.
   */
  function note(): string | undefined {
    const own = current.instructions ? words.toModel.instructions(current.name, current.instructions) : undefined;
    // On a branch that had a limit, the model is told, too, that there is none now.
    if (!limits(current) && !kept().some((entry) => entry.set && limits(entry.set))) return own;
    const said = limits(current) ? words.toModel.section(current, sandboxed(), pi.getActiveTools().filter(usable)) : current.name === NORMAL_NAME ? words.toModel.normal : words.toModel.noLimit(current.name);
    return own ? `${said}\n${own}` : said;
  }

  /** Whether the model may use this tool now; never the tool that hides the others. */
  const usable = (tool: string) => tool !== LOADOUT_TOOL && holds(current, tool, internal());

  /**
   * Hides from the model every active tool it may not use, and this tool itself. Pi asks before each request of a run, so
   * a switch holds from the next request, and leaves the hidden tools out of the declarations, its list of tools and its
   * rules alike. They stay active: nothing has to be put back on the way out of a set.
   */
  pi.registerTool({
    name: LOADOUT_TOOL,
    label: words.loadoutLabel,
    description: words.toModel.loadout,
    exposure: "model-only",
    parameters: { type: "object", properties: {} },
    prepareLoadout: (loadout: Loadout) => ({ hiddenDeclarations: loadout.declared.map((tool) => tool.name).filter((name) => !usable(name)) }),
    async execute() { return { content: [{ type: "text", text: words.toModel.loadout }], isError: true, details: {} }; },
  } as never);

  /** A request's messages with what the model is told in the system message they start with, as one more section of Pi's prompt. */
  function saying(messages: Messages, said: string): Messages {
    const first = messages[0];
    const system = first?.role === "system" ? first : undefined;
    const sections = { ...system?.sections, [SECTION]: `<${SECTION}>\n${said}\n</${SECTION}>` };
    return [system ? { ...system, sections } : { role: "system", content: "", sections, timestamp: 0 }, ...messages.slice(system ? 1 : 0)];
  }

  /** Whether a call may go on; a refusal says why to the model. Never asks the user. */
  function check(event: ToolCallEvent, on: { cwd: string }): ToolCallBlock | undefined | Promise<ToolCallBlock | undefined> {
    const refuse = (reason: string) => ({ block: true as const, reason });
    if (event.toolName === LOADOUT_TOOL) return refuse(words.toModel.loadout);
    if (!limits(current)) return undefined;
    if (event.toolName === "bash") {
      if (current.bash === "off") return refuse(words.toModel.bashOff(current.name));
      if (current.bash === "read-only" && !sandboxed()) {
        const command = (event.input as { command?: unknown }).command;
        if (typeof command !== "string") return refuse(words.toModel.notReadOnly(current.name));
        if (typeof onlyReadsFn !== "function") {
          return preloadReadOnly().then(
            () => (typeof onlyReadsFn === "function" ? check(event, on) : refuse(words.toModel.notReadOnly(current.name))),
            () => refuse(words.toModel.notReadOnly(current.name)),
          );
        }
        if (!onlyReadsFn(command, on.cwd, home)) return refuse(words.toModel.notReadOnly(current.name));
      }
      return undefined;
    }
    return usable(event.toolName) ? undefined : refuse(words.toModel.notInSet(event.toolName, current.name));
  }

  /** Never a throw or a rejection at Pi, which would show the raw error and stop the run: an error here blocks the call. */
  function guarded(event: ToolCallEvent, on: { cwd: string }): ToolCallBlock | undefined | Promise<ToolCallBlock | undefined> {
    const cannotCheck = () => ({ block: true as const, reason: words.toModel.cannotCheck });
    try {
      const out = check(event, on);
      return out instanceof Promise ? out.catch(cannotCheck) : out;
    } catch {
      return cannotCheck();
    }
  }

  /** What this lends the session: its check, and what commands are limited to, for a sandbox to hold them to. */
  const lent = lend({
    toolFilter: guarded,
    readOnly: () => (current.bash === "read-only" ? { network: current.network !== false } : undefined),
    refreshStatus: showStatus,
  });
  /**
   * Takes back this session's request that pi-subagents' children load this extension: one that starts from a copy of the
   * conversation finds the set in it.
   */
  let releaseSubagents = () => undefined as void;
  /** The session of `on`: the slots of its own, and its UI for the status line. Pi starts every session, also after /reload, with `session_start`. */
  function bind(on: ExtensionContext): void {
    context = on;
    session = on.sessionManager;
    lent.bind(session);
  }

  pi.on("session_start", (_event, on) => {
    bind(on);
    releaseSubagents();
    releaseSubagents = requireInSubagents(on.sessionManager.getSessionId(), "pi-toolsets", new URL("./index.ts", import.meta.url));
    restore(on, true);
    void preloadReadOnly().catch(() => undefined);
  });
  pi.on("session_tree", (_event, on) => restore(on));
  pi.on("before_agent_start", () => begin());
  pi.on("context_with_system", (event) => {
    try {
      const said = note();
      return said === undefined ? undefined : { messages: saying(event.messages, said) };
    } catch {
      // What another extension made of the messages cannot be read: the request goes as it is, and calls are still refused.
      return undefined;
    }
  });
  // This is the check that holds; the permission extension asks the same one through `toolFilter` (its `limit` says why).
  pi.on("tool_call", (event, on) => guarded(event, on));
  pi.on("session_shutdown", () => { lent.release(); releaseSubagents(); });

  return {
    restore, note, check,
    current: () => current,
    switchTo,
  };
}

export type Toolsets = ReturnType<typeof createToolsets>;

export default function toolsets(pi: ExtensionAPI): void {
  createToolsets(pi);
}
