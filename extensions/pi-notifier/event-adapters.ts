import { words } from "./copy.ts";
import {
  recordPermissionDecision,
  shouldNotifyPermissionRequest,
  type PermissionDecisionInfo,
  type PermissionRequestInfo,
} from "./permission-handler.ts";
import type { DispatchDedupeState } from "./dispatch-dedupe.ts";
import { debugLog, loadConfigOrDefault } from "./notifier-config.ts";
import type { DispatchContext, NotifyEvent } from "./notifier-types.ts";
import { isRecord } from "./notifier-utils.ts";

type EventAdapterDependencies = {
  dedupe: DispatchDedupeState;
  dispatch: (
    event: NotifyEvent,
    partial?: Partial<DispatchContext>,
  ) => void;
};

function readToolName(payload: unknown): string {
  if (!isRecord(payload)) return "";
  return String(payload.toolName ?? payload.tool ?? payload.name ?? "");
}

function readFirstString(
  record: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

export function readToolSummary(payload: unknown): string {
  if (!isRecord(payload)) return "";
  const summaryKeys = [
    "toolSummary",
    "summary",
    "command",
    "path",
    "question",
    "prompt",
    "message",
    "reason",
    "target",
    "value",
  ];
  const topLevel = readFirstString(payload, summaryKeys);
  if (topLevel) return topLevel;

  if (isRecord(payload.toolContext)) {
    const contextSummary = readFirstString(payload.toolContext, summaryKeys);
    if (contextSummary) return contextSummary;
  }

  for (const key of ["input", "toolInput", "args", "arguments"]) {
    const nested = payload[key];
    if (typeof nested === "string" && nested.trim()) return nested;
    if (!isRecord(nested)) continue;

    const nestedSummary = readFirstString(nested, summaryKeys);
    if (nestedSummary) return nestedSummary;
  }

  return "";
}

function normalizePermissionRequest(payload: unknown): PermissionRequestInfo {
  if (!isRecord(payload)) {
    return { toolName: "", toolSummary: "" };
  }

  const requestId =
    typeof payload.requestId === "string"
      ? payload.requestId
      : typeof payload.toolCallId === "string"
        ? payload.toolCallId
        : typeof payload.id === "string"
          ? payload.id
          : "";
  const surface = typeof payload.surface === "string" ? payload.surface : "";
  const value = typeof payload.value === "string" ? payload.value : "";
  const message = typeof payload.message === "string" ? payload.message : "";
  const source = typeof payload.source === "string" ? payload.source : "";
  const forwarding = isRecord(payload.forwarding)
    ? {
        requesterAgentName:
          typeof payload.forwarding.requesterAgentName === "string"
            ? payload.forwarding.requesterAgentName
            : null,
        requesterSessionId:
          typeof payload.forwarding.requesterSessionId === "string"
            ? payload.forwarding.requesterSessionId
            : null,
      }
    : null;
  const toolName =
    String(payload.toolName ?? payload.tool ?? payload.name ?? "") ||
    surface ||
    source;
  const toolSummary = readToolSummary(payload) || value;

  return {
    requestId: requestId || undefined,
    toolName,
    toolSummary: toolSummary || value || message,
    surface: surface || undefined,
    value: value || undefined,
    origin: typeof payload.origin === "string" ? payload.origin : undefined,
    forwarding,
  };
}

function workflowPermissionPathValue(
  payload: Record<string, unknown>,
): string {
  if (!Array.isArray(payload.paths)) return "";
  for (const pathValue of payload.paths) {
    if (typeof pathValue === "string" && pathValue.trim()) return pathValue;
    if (!isRecord(pathValue)) continue;
    const normalizedPath = readFirstString(pathValue, [
      "normalizedPath",
      "rawPath",
      "realPath",
    ]);
    if (normalizedPath) return normalizedPath;
  }
  return "";
}

function normalizeWorkflowPermissionRequest(
  payload: unknown,
): PermissionRequestInfo {
  if (!isRecord(payload)) return { toolName: "", toolSummary: "" };

  const pathValue = workflowPermissionPathValue(payload);
  const request = normalizePermissionRequest({
    ...payload,
    requestId: payload.toolCallId,
    surface: payload.operation,
    value: pathValue,
    toolSummary: pathValue || payload.reason,
    origin: "workflow-permission",
  });
  return request;
}

function normalizeScope(scope: unknown): string | undefined {
  if (typeof scope === "string") return scope;
  if (isRecord(scope) && typeof scope.type === "string") return scope.type;
  return undefined;
}

function normalizePermissionDecision(payload: unknown): PermissionDecisionInfo {
  if (!isRecord(payload)) {
    return { toolName: "", toolSummary: "" };
  }

  return {
    toolName: String(
      payload.toolName ?? payload.tool ?? payload.name ?? payload.surface ?? "",
    ),
    toolSummary: String(
      payload.toolSummary ??
        payload.summary ??
        payload.command ??
        payload.value ??
        "",
    ),
    surface: typeof payload.surface === "string" ? payload.surface : undefined,
    value: typeof payload.value === "string" ? payload.value : undefined,
    result: typeof payload.result === "string" ? payload.result : undefined,
    resolution:
      typeof payload.resolution === "string" ? payload.resolution : undefined,
    scope: normalizeScope(payload.scope),
    origin: typeof payload.origin === "string" ? payload.origin : undefined,
    matchedPattern:
      typeof payload.matchedPattern === "string"
        ? payload.matchedPattern
        : undefined,
  };
}

export function createNotifierEventAdapters({
  dedupe,
  dispatch,
}: EventAdapterDependencies) {
  function maybeDispatchPredictedPermission(
    request: PermissionRequestInfo,
    partial: Partial<DispatchContext>,
  ): void {
    const now = Date.now();
    if (dedupe.isPredictedPermissionDebounced(now)) {
      const config = loadConfigOrDefault();
      debugLog(config, "predicted permission skipped by debounce", partial);
      return;
    }

    if (dedupe.isDuplicatePredictedPermission(request, now)) {
      const config = loadConfigOrDefault();
      debugLog(config, "predicted permission skipped by duplicate prompt", {
        requestId: request.requestId,
        surface: request.surface,
        value: request.value,
        toolName: request.toolName,
      });
      return;
    }

    dedupe.rememberPredictedPermissionDispatch(now);
    dispatch("permission", partial);
  }

  function permissionUiPromptHandler(payload: unknown): void {
    const config = loadConfigOrDefault();
    if (
      config.permissionRequestSource !== "event" &&
      config.permissionRequestSource !== "both"
    ) {
      debugLog(
        config,
        "permissions:ui_prompt ignored by permissionRequestSource",
        config.permissionRequestSource,
      );
      return;
    }

    const request = normalizePermissionRequest(payload);
    if (dedupe.isDuplicateAcrossPermissionEventSources(request, "legacy")) {
      debugLog(
        config,
        "permissions:ui_prompt skipped by workflow migration dedupe",
        { requestId: request.requestId },
      );
      return;
    }
    if (dedupe.isDuplicatePermissionUiPrompt(request)) {
      debugLog(config, "permissions:ui_prompt skipped by duplicate prompt", {
        requestId: request.requestId,
        surface: request.surface,
        value: request.value,
        toolName: request.toolName,
      });
      return;
    }

    debugLog(config, "permissions:ui_prompt", request);
    dispatch("permission", {
      toolName: request.toolName,
      toolSummary:
        request.toolSummary ||
        request.value ||
        request.surface ||
        words.fallback.permission,
    });
  }

  function workflowPermissionPromptHandler(payload: unknown): void {
    const config = loadConfigOrDefault();
    if (
      config.permissionRequestSource !== "event" &&
      config.permissionRequestSource !== "both"
    ) {
      debugLog(
        config,
        "workflow-permission:prompt ignored by permissionRequestSource",
        config.permissionRequestSource,
      );
      return;
    }

    const request = normalizeWorkflowPermissionRequest(payload);
    if (dedupe.isDuplicateAcrossPermissionEventSources(request, "workflow")) {
      debugLog(
        config,
        "workflow-permission:prompt skipped by legacy migration dedupe",
        { requestId: request.requestId },
      );
      return;
    }
    if (dedupe.isDuplicatePermissionUiPrompt(request)) {
      debugLog(
        config,
        "workflow-permission:prompt skipped by duplicate prompt",
        {
          requestId: request.requestId,
          surface: request.surface,
          value: request.value,
          toolName: request.toolName,
        },
      );
      return;
    }

    debugLog(config, "workflow-permission:prompt", request);
    dispatch("permission", {
      toolName: request.toolName,
      toolSummary:
        request.toolSummary ||
        request.value ||
        request.surface ||
        words.fallback.permission,
    });
  }

  function decisionHandler(payload: unknown): void {
    const config = loadConfigOrDefault();
    const decision = normalizePermissionDecision(payload);
    recordPermissionDecision({
      decision,
      debugLog: (...args: unknown[]) => debugLog(config, ...args),
    });
    debugLog(config, "permissions:decision", decision);
  }

  function workflowPermissionDecisionHandler(payload: unknown): void {
    const config = loadConfigOrDefault();
    const request = normalizeWorkflowPermissionRequest(payload);
    const record = isRecord(payload) ? payload : {};
    const decision: PermissionDecisionInfo = {
      ...request,
      result:
        record.allowsToolCall === true
          ? "allow"
          : record.allowsToolCall === false
            ? "deny"
            : undefined,
      resolution:
        typeof record.finalAction === "string" ? record.finalAction : undefined,
      scope: normalizeScope(record.scope),
      matchedPattern:
        typeof record.matchedPattern === "string"
          ? record.matchedPattern
          : undefined,
    };
    recordPermissionDecision({
      decision,
      debugLog: (...args: unknown[]) => debugLog(config, ...args),
    });
    debugLog(config, "workflow-permission:decision", decision);
  }

  function toolCallHandler(payload: unknown): void {
    const config = loadConfigOrDefault();
    const toolName = readToolName(payload);
    const toolSummary = readToolSummary(payload);

    if (
      toolName === "ask_user_question" ||
      toolName.endsWith("ask_user_question")
    ) {
      dispatch("question", {
        toolName,
        toolSummary: toolSummary || words.fallback.question,
      });
      return;
    }

    if (
      config.permissionRequestSource !== "prediction" &&
      config.permissionRequestSource !== "both"
    ) {
      debugLog(
        config,
        "tool_call permission prediction skipped by permissionRequestSource",
        config.permissionRequestSource,
      );
      return;
    }

    const permissionRequest = normalizePermissionRequest(payload);
    if (
      shouldNotifyPermissionRequest({
        config,
        request: permissionRequest,
        debugLog: (...args: unknown[]) => debugLog(config, ...args),
      })
    ) {
      maybeDispatchPredictedPermission(permissionRequest, {
        toolName: permissionRequest.toolName || toolName,
        toolSummary:
          permissionRequest.toolSummary || toolSummary || words.fallback.permission,
      });
    }
  }

  return {
    permissionUiPromptHandler,
    workflowPermissionPromptHandler,
    decisionHandler,
    workflowPermissionDecisionHandler,
    toolCallHandler,
  };
}
