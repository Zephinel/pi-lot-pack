import type { DispatchContext, NotifyEvent } from "./notifier-types.ts";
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
  setNotifierEnabled,
  toggleNotifierEnabled,
} from "./notifier-config.ts";
import { createDispatchDedupeState } from "./dispatch-dedupe.ts";
import {
  createNotifierEventAdapters,
  readToolSummary,
} from "./event-adapters.ts";
import { dispatch } from "./dispatch.ts";
import { isRecord } from "./notifier-utils.ts";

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
    commandName: "pi-notifier",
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
  event: NotifyEvent,
  partial: Partial<DispatchContext> = {},
): void {
  dispatch(event, {
    ...runtimeDispatchContext(runtimeContext),
    ...partial,
  });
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

function registerNotifierCommand(pi: any): void {
  const config = loadConfigOrDefault();

  if (typeof pi?.registerCommand !== "function") {
    debugLog(
      config,
      "pi.registerCommand not available; /pi-notifier command disabled",
    );

    return;
  }

  const registerCommand = (name: string, command: Record<string, unknown>) => {
    try {
      pi.registerCommand(name, command);
    } catch (error) {
      debugLog(config, "pi.registerCommand failed", {
        name,
        error: String(error),
      });
    }
  };

  registerCommand("pi-notifier", {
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
          await openNotifications(ctx);
        } catch {
          notifyCommandResult(ctx, notifierEnabledStatus);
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

function onAgentEnd(
  runtimeContext: RuntimeContext,
  pi: any,
  payload: unknown,
): void {
  updateRuntimeContext(runtimeContext, pi, payload);
  setTimeout(() => updateRuntimeContext(runtimeContext, pi, payload), 350);

  const error =
    isRecord(payload) && typeof payload.error === "string" ? payload.error : "";
  if (error) {
    dispatchFromRuntime(runtimeContext, "error", { error, toolSummary: error });
    return;
  }

  dispatchFromRuntime(runtimeContext, "complete", {
    toolSummary: words.fallback.complete,
  });
}

function onSubagentEnd(
  runtimeContext: RuntimeContext,
  pi: any,
  payload: unknown,
): void {
  updateRuntimeContext(runtimeContext, pi, payload);
  dispatchFromRuntime(runtimeContext, "subagent_complete", {
    toolSummary: readToolSummary(payload) || words.fallback.subagent,
  });
}

export default function piNotifier(pi: any): void {
  const config = loadConfigOrDefault();
  const runtimeContext = createRuntimeContext();
  const dedupe = createDispatchDedupeState();
  const eventAdapters = createNotifierEventAdapters({
    dedupe,
    dispatch: (event, partial) =>
      dispatchFromRuntime(runtimeContext, event, partial),
  });

  updateRuntimeContext(runtimeContext, pi);
  registerNotifierCommand(pi);

  let eventBus: any = null;
  try {
    eventBus = pi?.events;
  } catch {
    debugLog(config, "pi.events not available");
  }

  const resetSessionState = () => {
    dedupe.reset();
    runtimeContext.agentStartAt = 0;
  };

  pi?.on?.("agent_start", (payload: unknown) =>
    onAgentStart(runtimeContext, pi, payload),
  );
  pi?.on?.("agent_end", (payload: unknown) =>
    onAgentEnd(runtimeContext, pi, payload),
  );
  pi?.on?.("subagent_end", (payload: unknown) =>
    onSubagentEnd(runtimeContext, pi, payload),
  );
  pi?.on?.("tool_call", eventAdapters.toolCallHandler);
  pi?.on?.("session_start", resetSessionState);
  pi?.on?.("session_shutdown", resetSessionState);

  eventBus?.on?.(
    "workflow-permission:prompt",
    eventAdapters.workflowPermissionPromptHandler,
  );
  eventBus?.on?.(
    "workflow-permission:decision",
    eventAdapters.workflowPermissionDecisionHandler,
  );
  eventBus?.on?.(
    "permissions:ui_prompt",
    eventAdapters.permissionUiPromptHandler,
  );
  eventBus?.on?.("permissions:decision", eventAdapters.decisionHandler);

  debugLog(config, "loaded", {
    configPath: configPath(),
    permissionRequestSource: config.permissionRequestSource,
    notificationSystem: config.notificationSystem,
  });
}
