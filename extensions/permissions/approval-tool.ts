/**
 * The ask-for-approval tool: with it the model asks the user about a call Approve for me did not allow. It is
 * not shown to the model until such a call was blocked in a session with a screen.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { text } from "./copy.ts";
import { APPROVAL_TOOL, toModel } from "./model-copy.ts";
import { isOwnTool } from "./sandbox.ts";

/** Registers the tool; `approve` gives what the model is told. */
export function registerApprovalTool(pi: ExtensionAPI, approve: (call: string, reason: string, context: ExtensionContext) => Promise<string>) {
  pi.registerTool({
    name: APPROVAL_TOOL, label: text.delegate.approvalLabel, description: toModel.approval.description, defaultActive: false,
    parameters: { type: "object", properties: { call: { type: "string", description: toModel.approval.call }, reason: { type: "string", description: toModel.approval.reason } }, required: ["call", "reason"] },
    async execute(_id: string, params: { call?: unknown; reason?: unknown }, _signal: AbortSignal | undefined, _update: unknown, context: ExtensionContext) {
      const call = typeof params?.call === "string" ? params.call : "";
      const reason = typeof params?.reason === "string" ? params.reason : "";
      const told = await approve(call, reason, context);
      return { content: [{ type: "text", text: told }], details: {} };
    },
  } as never);
  return {
    /** A call it did not allow can be asked about from now on: the tool is offered to the model. */
    offer(): void {
      try { const active = pi.getActiveTools(); if (!active.includes(APPROVAL_TOOL)) pi.setActiveTools([...active, APPROVAL_TOOL]); } catch { /* the model is told to say it in its reply then */ }
    },
    /** Whether the tool Pi has under this name is this extension's own. */
    own: () => isOwnTool(pi.getAllTools().find((tool) => tool.name === APPROVAL_TOOL), APPROVAL_TOOL),
  };
}
