/**
 * Lightweight entry for the permission extension: registers flags, commands, the ask-for-approval tool and event
 * listeners synchronously at load, reads no file, and loads `./runtime.ts` on the first session start or user action.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { registerCommand } from "../shared/command.ts";
import { noteRenderer } from "../shared/note-view.ts";
import { ours, told, type Told } from "../../src/permissions/system-error.ts";
import { completions } from "./command-completions.ts";
import { text } from "./copy.ts";
import { DELEGATE_FLAG } from "./delegate-copy.ts";
import { approvalToolSpec, NOTE_MESSAGE, PERMISSIONS_EVENTS, STATUS_KEY } from "./manifest.ts";
import { APPROVAL_TOOL } from "./model-copy.ts";

type EventHandler = (event: unknown, context: unknown) => unknown;
type CommandSpec = { handler: (args: string, context: ExtensionContext) => Promise<void> | void };
type ToolSpec = { name?: string; execute?: (id: string, params: unknown, signal: unknown, update: unknown, context: unknown) => Promise<unknown> };

const KNOWN_EVENTS = new Set<string>(PERMISSIONS_EVENTS);
const KNOWN_COMMANDS = new Set(["permissions"]);

export interface EntryOptions {
  runtimeDir?: string;
  home?: string;
  /** Loader for `./runtime.ts`; tests override this to simulate load failures. */
  loadRuntime?: () => Promise<typeof import("./runtime.ts")>;
}

export default function permissions(pi: ExtensionAPI, options?: EntryOptions): void {
  const loadRuntime = typeof options?.loadRuntime === "function" ? options.loadRuntime : () => import("./runtime.ts");

  let loading: Promise<void> | undefined;
  let loadedHandlers: Map<string, EventHandler[]> | undefined;
  let toldLoadError = false;
  let statusShownOn: unknown;
  const loadedCommands = new Map<string, CommandSpec>();
  let approvalExecute: ToolSpec["execute"] | undefined;

  const errorReason = (error: unknown): Told | undefined => {
    const said = told(error);
    return said ? ours(said.trim().slice(0, 160)) : undefined;
  };
  const reportLoadFailure = (context: unknown, error: unknown): void => {
    const ctx = context as { hasUI?: boolean; ui?: { notify?: (message: string, level: "warning") => void; setStatus?: (key: string, text: string) => void } } | undefined;
    if (!ctx?.ui || ctx.hasUI === false) return;
    if (statusShownOn !== ctx.ui) {
      statusShownOn = ctx.ui;
      try { ctx.ui.setStatus?.(STATUS_KEY, `${text.status.prefix}: ${text.status.loadFailed}`); } catch { /* no status line in this mode */ }
    }
    if (toldLoadError || typeof ctx.ui.notify !== "function") return;
    toldLoadError = true;
    try { ctx.ui.notify(text.entry.loadFailed(errorReason(error)), "warning"); } catch { /* no UI in this mode */ }
  };

  function ensureRuntime(): Promise<void> {
    if (loadedHandlers) return Promise.resolve();
    // Do not reset `loading` on failure: a later retry without `session_start` would leave `ready()` waiting forever.
    return (loading ??= loadRuntime().then(({ createPermissions }) => {
      const handlers = new Map<string, EventHandler[]>();
      const proxyPi = new Proxy(pi, {
        get(target, prop, receiver) {
          if (prop === "on") {
            return (event: string, handler: EventHandler) => {
              if (!KNOWN_EVENTS.has(event)) { target.on(event as never, handler as never); return; }
              const list = handlers.get(event) ?? [];
              list.push(handler);
              handlers.set(event, list);
            };
          }
          if (prop === "registerCommand") {
            return (name: string, spec: CommandSpec) => {
              if (!KNOWN_COMMANDS.has(name)) { registerCommand(target, "permissions", name, spec as never); return; }
              loadedCommands.set(name, spec);
            };
          }
          if (prop === "registerFlag") {
            return (name: string, spec: unknown) => {
              if (name !== DELEGATE_FLAG) target.registerFlag?.(name, spec as never);
            };
          }
          if (prop === "registerTool") {
            return (tool: ToolSpec) => {
              if (tool?.name === APPROVAL_TOOL) { approvalExecute = tool.execute; return; }
              return target.registerTool(tool as never);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      createPermissions(proxyPi, options);
      loadedHandlers = handlers;
    }));
  }

  // At load: Pi draws the messages of a resumed session before it starts.
  pi.registerMessageRenderer?.(NOTE_MESSAGE, noteRenderer(text.entry.noteTitle));
  pi.registerFlag?.(DELEGATE_FLAG, { type: "boolean", default: false, description: text.delegate.flagHelp });

  pi.registerTool({
    ...approvalToolSpec(),
    async execute(id: string, params: unknown, signal: unknown, update: unknown, context: unknown) {
      try { await ensureRuntime(); } catch (error) { reportLoadFailure(context, error); return { content: [{ type: "text", text: text.entry.cannotJudge }], details: {} }; }
      return approvalExecute!(id, params, signal, update, context);
    },
  } as never);

  const runCommand = (name: string) => async (args: string, context: ExtensionContext) => {
    try { await ensureRuntime(); } catch (error) { reportLoadFailure(context, error); return; }
    await loadedCommands.get(name)?.handler(args, context);
  };

  registerCommand(pi, "permissions", "permissions", {
    description: text.entry.commandDescription,
    getArgumentCompletions: completions,
    handler: runCommand("permissions"),
  });

  const cannotJudge = () => ({ block: true as const, reason: text.entry.cannotJudge });
  for (const name of PERMISSIONS_EVENTS) {
    const dispatch = (event: unknown, context: unknown): unknown => {
      if (loadedHandlers) {
        const list = loadedHandlers.get(name);
        if (!list?.length) return undefined;
        let out: unknown;
        for (const fn of list) {
          const result = fn(event, context);
          if (result !== undefined) out = result;
        }
        return out;
      }
      if (name === "session_shutdown") return undefined;
      return ensureRuntime().then(
        () => dispatch(event, context),
        (error) => {
          reportLoadFailure(context, error);
          return name === "tool_call" ? cannotJudge() : undefined;
        },
      );
    };
    pi.on(name as never, dispatch as never);
  }
}
