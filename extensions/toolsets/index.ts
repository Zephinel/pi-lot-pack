/**
 * Tool sets, loaded by the permission extension's entry: the same process runs the gate, the sandbox's
 * `bash` and the looks at tools' code, which a set works with. The entry calls `check` before and after the gate, so
 * that a call the set does not hold never reaches a question, and an answer given while the set changed does not count.
 *
 * Pi has no one interface for what the model may see: it declares the active tools, MCP and `tool_search` activate tools
 * themselves, and a tool registered late is active at once. So the active tools are set again at each run and after each
 * turn, and `check` refuses what is outside the set, also what another tool calls.
 */
import { join } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { Investigation } from "../../src/investigation/store.ts";
import { holds, limits, nextSet, NORMAL, NORMAL_NAME, PI_ONLY_NAME, type ToolSet } from "../../src/toolsets/model.ts";
import { onlyReads } from "../../src/toolsets/read-only.ts";
import { readSets, toolsetsFile, writeSet } from "../../src/toolsets/store.ts";
import { words } from "./copy.ts";
import { pureArguments, replaceProcess } from "./restart.ts";

export const STATUS_KEY = "toolset";
export const ENTRY_TYPE = "toolset";
export const FLAG = "toolset";
export const CYCLE_KEY = "ctrl+alt+t";

export interface ToolsetOptions {
  /** The extension's state folder. */
  state: string;
  home: string;
  /** Where Pi only keeps its sessions. */
  sessions: string;
  /** Tools a set does not speak about: this extension's own way to ask the user. */
  internal: readonly string[];
  /** Whether a read-only command would run inside the sandbox now. */
  sandboxed: () => boolean;
  /** Writes a refusal in the log. */
  refused: (entry: { tool: string; call: string; set: string }) => void;
  /** Reads what looks found, also those decided about, and starts new ones without the window for deciding. */
  looks: { all(): Promise<readonly Investigation[]>; start(context: ExtensionContext, tools: readonly string[]): Promise<void>; lookable(): Promise<readonly string[]>; current(item: Investigation): boolean };
  /** What must happen before the process is replaced, because what waits for its exit will not run. */
  beforeReplace?: () => void;
  /** Replaces the process as it exits; a test sets its own. */
  replace?: (args: readonly string[]) => void;
}

export function createToolsets(pi: ExtensionAPI, options: ToolsetOptions) {
  const file = toolsetsFile(options.state);
  let current: ToolSet = NORMAL;
  let context: ExtensionContext | undefined;
  /**
   * The active tools as they were before any limit: going back to normal is these, whatever sets came between. Kept in
   * the session with the set, so that it holds after /reload and a resume.
   */
  let base: string[] | undefined;
  /** What this last made the active tools. */
  let expected: string[] | undefined;
  /** Whether this branch of the session ever had a limit: then the model is told, too, that there is none now. */
  let everLimited = false;

  const showStatus = () => {
    if (!context?.hasUI) return;
    const on = limits(current);
    try { context.ui.setStatus(STATUS_KEY, on ? words.status(current.name, current.bash === "read-only" && !options.sandboxed()) : undefined); } catch { /* no status line in this mode */ }
  };

  /** The active tools the set allows. Sets nothing when they are as they should be, so that it costs nothing to call. */
  function enforce(): void {
    const active = pi.getActiveTools();
    const all = pi.getAllTools().map((tool) => tool.name);
    let next: string[];
    if (limits(current)) {
      base ??= active;
      const named = current.tools === "all" ? [] : current.tools;
      // A tool that appeared since the last time, such as a late MCP server's, belongs to what going back gives back.
      base = [...new Set([...base, ...active.filter((tool) => !(expected ?? active).includes(tool))])];
      next = [...new Set([...base, ...named])].filter((tool) => all.includes(tool) && holds(current, tool, options.internal));
      expected = next;
    } else {
      if (!base) return;
      next = [...new Set([...base, ...active.filter((tool) => options.internal.includes(tool))])].filter((tool) => all.includes(tool));
      base = undefined;
      expected = undefined;
    }
    if (next.length !== active.length || next.some((tool) => !active.includes(tool))) pi.setActiveTools(next);
  }

  const remember = () => { try { pi.appendEntry(ENTRY_TYPE, { set: current, ...(base ? { base } : {}) }); } catch { /* this session only */ } };

  function use(set: ToolSet): void {
    current = set;
    enforce();
    remember();
    if (limits(set)) everLimited = true;
    showStatus();
  }

  /** Pi only: the session ends once the agent is idle, and the process becomes a Pi without extensions. */
  function restartPure(on: ExtensionContext): void {
    if (on.mode !== "tui") { on.ui.notify(words.piOnly.noScreen, "warning"); return; }
    const model = on.model ? `${on.model.provider}/${on.model.id}` : undefined;
    let thinking: string | undefined;
    try { thinking = pi.getThinkingLevel(); } catch { /* the default */ }
    const args = pureArguments(model, thinking, options.sessions);
    process.once("exit", () => {
      options.beforeReplace?.();
      (options.replace ?? ((given) => replaceProcess(given, words.piOnly.failed)))(args);
    });
    on.shutdown();
  }

  /** Switches by name; false when there is none. */
  function switchTo(name: string, on: ExtensionContext): boolean {
    if (name === PI_ONLY_NAME) { restartPure(on); return true; }
    const set = name === NORMAL_NAME ? NORMAL : readSets(file).sets.find((item) => item.name === name);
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

  pi.registerCommand("toolset", {
    description: words.commandHelp,
    // A whole name offers nothing: with a list open, Pi's editor takes Enter to fill in the choice, not to run the command.
    getArgumentCompletions: (prefix: string) => {
      const names = [NORMAL_NAME, ...readSets(file).sets.map((set) => set.name), PI_ONLY_NAME];
      const fits = names.filter((name) => name.startsWith(prefix));
      return names.includes(prefix) || !fits.length ? null : fits.map((name) => ({ value: name, label: name }));
    },
    handler: async (args: string, on: ExtensionContext) => {
      context = on;
      const name = args.trim();
      tell(on);
      if (name) {
        if (!switchTo(name, on)) on.ui.notify(words.noSuchSet(name, [NORMAL_NAME, ...readSets(file).sets.map((set) => set.name), PI_ONLY_NAME]), "warning");
        return;
      }
      if (!on.hasUI) { on.ui.notify(words.switched(current.name), "info"); return; }
      try {
        const { openToolsets } = await import("./pages.ts");
        await openToolsets(on as never, {
          sets: () => readSets(file).sets,
          active: () => current.name,
          sandboxed: () => options.sandboxed(),
          use: (picked) => { switchTo(picked, on); return "leave"; },
          save: async (set) => {
            try { writeSet(file, set.name, set); } catch { if (current.name === set.name) use(set); return false; }
            if (current.name === set.name) use(set);
            return true;
          },
          remove: async (name) => {
            try { writeSet(file, name, undefined); } catch { return false; }
            if (current.name === name) use(readSets(file).sets.find((set) => set.name === name) ?? NORMAL);
            return true;
          },
          tools: async () => {
            const [found, lookable] = await Promise.all([options.looks.all(), options.looks.lookable()]);
            return pi.getAllTools().filter((tool) => tool.name !== "bash" && !options.internal.includes(tool.name)).map((tool) => {
              const look = found.find((item) => item.tool === tool.name);
              const source = tool.sourceInfo?.source;
              return { name: tool.name, ...(source && source !== "builtin" ? { source } : {}), lookable: lookable.includes(tool.name), ...((tool as { annotations?: { readOnlyHint?: boolean } }).annotations?.readOnlyHint ? { readOnlyHint: true } : {}), ...(look ? { look, current: options.looks.current(look) } : {}) };
            });
          },
          look: (tools) => options.looks.start(on, tools),
        });
      } catch { on.ui.notify(words.switched(current.name), "info"); }
    },
  });

  // A key that goes round, and the keys the user gave: read as extensions load, so a new one applies after /reload.
  pi.registerShortcut?.(CYCLE_KEY as never, { description: words.commandHelp, handler: async (on) => { context = on as ExtensionContext; const next = nextSet(readSets(file).sets, current.name); switchTo(next.name, on as ExtensionContext); } });
  for (const set of readSets(file).sets) {
    if (set.key) pi.registerShortcut?.(set.key as never, { description: words.switched(set.name), handler: async (on) => { context = on as ExtensionContext; switchTo(set.name, on as ExtensionContext); } });
  }

  return {
    /**
     * At the start of a session, and when the user moves in the session's tree: the set this branch last had, as it was,
     * so that it holds even if the saved one was changed or removed since.
     */
    restore(on: ExtensionContext): void {
      context = on;
      const entries = on.sessionManager.getBranch?.() ?? [];
      const saved = [...entries].reverse().find((entry) => entry.type === "custom" && (entry as { customType?: string }).customType === ENTRY_TYPE) as { data?: { set?: ToolSet; base?: string[] } } | undefined;
      let set = saved?.data?.set ?? NORMAL;
      base = saved?.data?.base;
      expected = undefined;
      if (!saved) {
        const flag = pi.getFlag?.(FLAG);
        if (typeof flag === "string" && flag) {
          const named = flag === NORMAL_NAME ? NORMAL : readSets(file).sets.find((item) => item.name === flag);
          if (named) set = named; else on.ui?.notify(words.flagUnknown(flag), "warning");
        }
      } else if (set.name !== NORMAL_NAME && !readSets(file).sets.some((item) => item.name === set.name)) on.ui?.notify(words.setGone(set.name), "warning");
      else if (set.name !== NORMAL_NAME) set = readSets(file).sets.find((item) => item.name === set.name) ?? set;
      current = set;
      everLimited = entries.some((entry) => entry.type === "custom" && (entry as { customType?: string }).customType === ENTRY_TYPE && limits((entry as { data?: { set?: ToolSet } }).data?.set ?? NORMAL)) || limits(current);
      enforce();
      if (on.hasUI) tell(on);
      showStatus();
    },
    /** Before each run: the tools. */
    beforeRun(): void {
      enforce();
      showStatus();
    },
    /**
     * What the model is told, added to each request and never kept in the session. It is made from
     * the set in force each time, as `@narumitw/pi-plan-mode` checks its mode on each request: nothing keeps track of what
     * the model has heard, so a switch during a run, a change on the page, /reload, a retry or a summary cannot leave it wrong.
     * At the end of the request, the prefix a provider has cached stays as it is.
     */
    note() {
      if (!limits(current) && !everLimited) return undefined;
      return { role: "custom" as const, customType: ENTRY_TYPE, content: limits(current) ? words.toModel.section(current, options.sandboxed()) : current.name === NORMAL_NAME ? words.toModel.normal : words.toModel.noLimit(current.name), display: false, timestamp: 0 };
    },
    /** After each turn, for what activated tools during it. */
    afterTurn: enforce,
    /** Whether a call may go on; a refusal says why to the model. Never asks the user. */
    check(event: { toolName: string; toolCallId: string; input?: unknown }, on: { cwd: string }): { block: true; reason: string } | undefined {
      if (!limits(current) || options.internal.includes(event.toolName)) return undefined;
      const refuse = (reason: string) => { options.refused({ tool: event.toolName, call: event.toolCallId, set: current.name }); return { block: true as const, reason }; };
      if (event.toolName === "bash") {
        if (current.bash === "off") return refuse(words.toModel.bashOff(current.name));
        if (current.bash === "read-only" && !options.sandboxed()) {
          const command = (event.input as { command?: unknown } | null | undefined)?.command;
          if (typeof command !== "string" || !onlyReads(command, on.cwd, options.home)) return refuse(words.toModel.notReadOnly(current.name));
        }
        return undefined;
      }
      return holds(current, event.toolName, options.internal) ? undefined : refuse(words.toModel.notInSet(event.toolName, current.name));
    },
    /** What the sandbox's `bash` is limited to now, when read-only commands are in force. */
    readOnly: (): { network: boolean } | undefined => (current.bash === "read-only" ? { network: current.network !== false } : undefined),
    current: () => current,
    switchTo,
    sessionsOf: (agentDir: string) => join(agentDir, "pi-only-sessions"),
  };
}

export type Toolsets = ReturnType<typeof createToolsets>;
