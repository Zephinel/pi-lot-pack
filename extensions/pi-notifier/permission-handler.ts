// ── Permission decision recording and prediction fallback ──────────────────
//
// Default mode is "event": pi-notifier listens to suite-owned
// `workflow-permission:prompt` events. Legacy `permissions:ui_prompt` events
// remain a migration adapter.
//
// "prediction" and "both" remain as compatibility/fallback modes only.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface PermissionRequestInfo {
  requestId?: string;
  toolName: string;
  toolSummary: string;
  surface?: string;
  value?: string;
  origin?: string;
  forwarding?: {
    requesterAgentName?: string | null;
    requesterSessionId?: string | null;
  } | null;
}

export interface PermissionDecisionInfo extends PermissionRequestInfo {
  result?: string;
  resolution?: string;
  scope?: string;
  matchedPattern?: string;
}

export interface PermissionPredictionConfig {
  permissionConfigPath?: string | null;
  permissionFallbackNotify: boolean;
  permissionRequestSource: "event" | "prediction" | "both";
}

export interface PermissionPredictionContext {
  config: PermissionPredictionConfig;
  request: PermissionRequestInfo;
  debugLog: (...args: unknown[]) => void;
}

interface SessionApproval {
  surface: string;
  pattern: string;
}

type PermissionState = "allow" | "deny" | "ask" | "unknown";

const sessionApprovals: SessionApproval[] = [];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPermissionConfig(
  configPath: string | null | undefined,
  debugLog: (...args: unknown[]) => void,
): Record<string, unknown> | null {
  if (!configPath) return null;

  try {
    if (!existsSync(configPath)) return null;
    const raw = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
    return isRecord(raw) ? raw : null;
  } catch (error) {
    debugLog("permission-handler: failed to read config", {
      configPath,
      error,
    });
    return null;
  }
}

function normalizeState(value: unknown): PermissionState {
  if (value === "allow" || value === "deny" || value === "ask") return value;
  return "unknown";
}

function expandHomePattern(pattern: string): string {
  if (pattern === "~" || pattern === "$HOME") {
    return homedir();
  }
  if (pattern.startsWith("~/") || pattern.startsWith("~\\")) {
    return join(homedir(), pattern.slice(2));
  }
  if (pattern.startsWith("$HOME/") || pattern.startsWith("$HOME\\")) {
    return join(homedir(), pattern.slice(6));
  }
  return pattern;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wildcardPatternRegExp(pattern: string): RegExp {
  let escaped = expandHomePattern(pattern)
    .split("*")
    .map((part) => escapeRegExp(part).replaceAll("\\?", "."))
    .join(".*");

  if (escaped.endsWith(" .*")) {
    escaped = `${escaped.slice(0, -3)}( .*)?`;
  }

  return new RegExp(`^${escaped}$`, "s");
}

function patternMatches(pattern: string, value: string): boolean {
  return wildcardPatternRegExp(pattern).test(value);
}

function getRuleMapState(
  rules: Record<string, unknown>,
  value: string | null,
): PermissionState {
  let matchedState: PermissionState = "unknown";

  for (const [pattern, stateValue] of Object.entries(rules)) {
    const state = normalizeState(stateValue);
    if (state === "unknown") continue;
    if (!value && pattern !== "*") continue;
    if (patternMatches(pattern, value ?? "")) {
      matchedState = state;
    }
  }

  return matchedState;
}

function getPermissionState(
  surface: string,
  value: string | null,
  config: Record<string, unknown> | null,
  fallbackNotify: boolean,
): PermissionState {
  if (!config) return fallbackNotify ? "ask" : "unknown";

  const permission = config.permission;
  if (!isRecord(permission)) return fallbackNotify ? "ask" : "unknown";

  const direct = normalizeState(permission[surface]);
  if (direct !== "unknown") return direct;

  const surfaceRules = permission[surface];
  if (isRecord(surfaceRules)) {
    const matched = getRuleMapState(surfaceRules, value);
    if (matched !== "unknown") return matched;
  }

  const universal = normalizeState(permission["*"]);
  if (universal !== "unknown") return universal;

  return fallbackNotify ? "ask" : "unknown";
}

function normalizeToolToSurface(
  toolName: string,
  explicitSurface?: string,
): string {
  if (explicitSurface) return explicitSurface;
  if (!toolName) return "unknown";
  if (toolName.startsWith("mcp__")) return "mcp";

  switch (toolName) {
    case "bash":
    case "read":
    case "write":
    case "edit":
    case "grep":
    case "find":
    case "ls":
    case "question":
    case "skill":
      return toolName;
    default:
      return toolName;
  }
}

function requestValue(request: PermissionRequestInfo): string | null {
  return request.value || request.toolSummary || null;
}

function isApprovedBySession(surface: string, value: string | null): boolean {
  if (!value) return false;

  return sessionApprovals.some((approval) => {
    if (approval.surface !== surface) return false;
    return patternMatches(approval.pattern, value);
  });
}

function recordSessionApproval(surface: string, pattern: string): void {
  const alreadyRecorded = sessionApprovals.some(
    (approval) => approval.surface === surface && approval.pattern === pattern,
  );

  if (!alreadyRecorded) {
    sessionApprovals.push({ surface, pattern });
  }
}

function approvalPattern(decision: PermissionDecisionInfo): string | null {
  return (
    decision.matchedPattern || decision.value || decision.toolSummary || null
  );
}

function isSessionApproval(decision: PermissionDecisionInfo): boolean {
  return (
    decision.scope === "session" ||
    decision.resolution === "user_approved_for_session" ||
    decision.resolution === "session_approved"
  );
}

export function recordPermissionDecision(opts: {
  decision: PermissionDecisionInfo;
  debugLog: (...args: unknown[]) => void;
}): void {
  const { decision, debugLog } = opts;
  const surface = normalizeToolToSurface(decision.toolName, decision.surface);

  debugLog("permission-handler: decision", {
    surface,
    value: decision.value,
    result: decision.result,
    resolution: decision.resolution,
    scope: decision.scope,
    origin: decision.origin,
    matchedPattern: decision.matchedPattern,
  });

  if (!surface || surface === "unknown") return;
  if (decision.result !== "allow") return;
  if (!isSessionApproval(decision)) return;

  const pattern = approvalPattern(decision);
  if (!pattern) {
    debugLog("permission-handler: session approval skipped without pattern", {
      surface,
    });
    return;
  }

  recordSessionApproval(surface, pattern);
  debugLog("permission-handler: session approval recorded", {
    surface,
    pattern,
  });
}

export function shouldNotifyPermissionRequest(
  ctx: PermissionPredictionContext,
): boolean {
  const { config, request, debugLog } = ctx;

  if (config.permissionRequestSource === "event") {
    return false;
  }

  const surface = normalizeToolToSurface(request.toolName, request.surface);
  const value = requestValue(request);

  if (isApprovedBySession(surface, value)) {
    debugLog("permission-handler: prediction skipped by session approval", {
      surface,
      value,
    });
    return false;
  }

  const permissionConfig = readPermissionConfig(
    config.permissionConfigPath,
    debugLog,
  );
  const state = getPermissionState(
    surface,
    value,
    permissionConfig,
    config.permissionFallbackNotify,
  );
  const shouldNotify = state === "ask";

  debugLog("permission-handler: prediction", {
    surface,
    value,
    state,
    shouldNotify,
  });

  return shouldNotify;
}
