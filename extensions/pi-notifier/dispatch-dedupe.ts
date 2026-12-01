import type { PermissionRequestInfo } from "./permission-handler.ts";

const PERMISSION_EVENT_DEBOUNCE_MS = 3000;
const PERMISSION_NOTIFICATION_DEDUP_LIMIT = 200;

type PermissionEventSource = "workflow" | "legacy";

function permissionRequestDedupeKey(
  request: PermissionRequestInfo,
): string | null {
  if (request.requestId) return ["request", request.requestId].join("\u001f");

  const surface = request.surface || request.toolName;
  const value = request.value || request.toolSummary;
  if (!surface && !value) return null;

  return ["shape", surface, value].join("\u001f");
}

function permissionPromptDedupeKey(
  request: PermissionRequestInfo,
): string | null {
  const surface = request.surface ?? "";
  const value = request.value ?? "";
  const toolName = request.toolName;
  const toolSummary = request.toolSummary;

  if (request.requestId) {
    return [
      "prompt",
      request.requestId,
      surface,
      value,
      toolName,
      toolSummary,
    ].join("\u001f");
  }

  if (!surface && !value && !toolName && !toolSummary) return null;

  return ["shape", surface, value, toolName, toolSummary].join("\u001f");
}

function isExpiredPermissionNotificationKey(
  key: string,
  seenAt: number,
  now: number,
): boolean {
  return (
    key.startsWith("shape\u001f") &&
    now - seenAt > PERMISSION_EVENT_DEBOUNCE_MS
  );
}

export function createDispatchDedupeState() {
  let lastPermissionNotificationAt = 0;
  const seenPermissionNotificationKeys = new Map<string, number>();
  const seenPermissionEventSources = new Map<string, PermissionEventSource>();

  function reset(): void {
    seenPermissionNotificationKeys.clear();
    seenPermissionEventSources.clear();
  }

  function rememberPermissionNotificationKey(key: string, now: number): void {
    seenPermissionNotificationKeys.set(key, now);
    if (
      seenPermissionNotificationKeys.size > PERMISSION_NOTIFICATION_DEDUP_LIMIT
    ) {
      const oldest = seenPermissionNotificationKeys.keys().next().value;
      if (oldest) seenPermissionNotificationKeys.delete(oldest);
    }
  }

  function hasPermissionNotificationKey(key: string, now: number): boolean {
    const seenAt = seenPermissionNotificationKeys.get(key);
    if (seenAt !== undefined) {
      if (!isExpiredPermissionNotificationKey(key, seenAt, now)) return true;
      seenPermissionNotificationKeys.delete(key);
    }

    return false;
  }

  function isDuplicateAcrossPermissionEventSources(
    request: PermissionRequestInfo,
    source: PermissionEventSource,
  ): boolean {
    if (!request.requestId) return false;

    const key = ["request", request.requestId].join("\u001f");
    const existingSource = seenPermissionEventSources.get(key);
    if (existingSource && existingSource !== source) return true;
    if (!existingSource) {
      seenPermissionEventSources.set(key, source);
    }
    return false;
  }

  function isDuplicatePredictedPermission(
    request: PermissionRequestInfo,
    now: number,
  ): boolean {
    const requestKey = permissionRequestDedupeKey(request);
    const promptKey = permissionPromptDedupeKey(request);

    if (requestKey && hasPermissionNotificationKey(requestKey, now)) {
      return true;
    }
    if (promptKey && hasPermissionNotificationKey(promptKey, now)) return true;

    if (requestKey) rememberPermissionNotificationKey(requestKey, now);
    if (promptKey && promptKey !== requestKey) {
      rememberPermissionNotificationKey(promptKey, now);
    }

    return false;
  }

  function isDuplicatePermissionUiPrompt(
    request: PermissionRequestInfo,
  ): boolean {
    const now = Date.now();
    const requestKey = permissionRequestDedupeKey(request);
    const promptKey = permissionPromptDedupeKey(request);

    if (requestKey && hasPermissionNotificationKey(requestKey, now)) {
      return true;
    }
    if (promptKey && hasPermissionNotificationKey(promptKey, now)) return true;

    if (promptKey) rememberPermissionNotificationKey(promptKey, now);
    return false;
  }

  function isPredictedPermissionDebounced(now: number): boolean {
    return now - lastPermissionNotificationAt < PERMISSION_EVENT_DEBOUNCE_MS;
  }

  function rememberPredictedPermissionDispatch(now: number): void {
    lastPermissionNotificationAt = now;
  }

  return {
    reset,
    isDuplicateAcrossPermissionEventSources,
    isDuplicatePredictedPermission,
    isDuplicatePermissionUiPrompt,
    isPredictedPermissionDebounced,
    rememberPredictedPermissionDispatch,
  };
}

export type DispatchDedupeState = ReturnType<typeof createDispatchDedupeState>;
