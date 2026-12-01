import type { DispatchContext } from "./notifier-types.ts";
import { localTimestamp } from "./notifier-utils.ts";

function nowTimestamp(): string {
  return localTimestamp();
}

function compactParts(parts: Array<string | undefined>): string {
  return parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" · ");
}

function templateValue(ctx: DispatchContext, key: string): string {
  const modelLabel = compactParts([ctx.provider, ctx.model]);
  const prompt = ctx.prompt?.trim() ?? "";
  const toolName = ctx.toolName?.trim() ?? "";
  const timestamp = nowTimestamp();

  const values: Record<string, string> = {
    event: ctx.event,
    title: ctx.title ?? "",
    message: ctx.message ?? "",
    prompt: ctx.prompt ?? "",
    projectName: ctx.projectName ?? "",
    sessionTitle: ctx.sessionTitle ?? "",
    model: ctx.model ?? "",
    provider: ctx.provider ?? "",
    modelLabel,
    cwd: ctx.cwd ?? "",
    toolName: ctx.toolName ?? "",
    toolSummary: ctx.toolSummary ?? "",
    durationMs: String(ctx.durationMs ?? ""),
    error: ctx.error ?? "",
    permissionScope: ctx.permissionScope ?? "",
    permissionResult: ctx.permissionResult ?? "",
    timestamp,
    promptSuffix: prompt ? ` - ${prompt}` : "",
    toolNameSuffix: toolName ? ` · ${toolName}` : "",
    modelSuffix: modelLabel ? ` · ${modelLabel}` : "",
    timestampSuffix: ` · ${timestamp}`,
    scopeSuffix: ctx.permissionScope ? ` · ${ctx.permissionScope}` : "",
  };

  return values[key] ?? "";
}

export function renderTemplate(
  template: string | undefined,
  ctx: DispatchContext,
  fallback: string,
): string {
  const source = template && template.trim() ? template : fallback;
  return source.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) =>
    templateValue(ctx, key),
  );
}
