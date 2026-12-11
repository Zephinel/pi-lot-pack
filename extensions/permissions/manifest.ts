/**
 * Shared registration metadata for the permission extension, kept free of heavy runtime modules so the lightweight
 * entry (`index.ts`) and `approval-tool.ts` share one source of truth.
 */
import { text } from "./copy.ts";
import { APPROVAL_TOOL, toModel } from "./model-copy.ts";

/** The type of the message that takes the user's note to the model. */
export const NOTE_MESSAGE = "permissions-note";
export const STATUS_KEY = "permissions";

/** Static definition of the ask-for-approval tool shared between `index.ts` and `approval-tool.ts`. */
export const approvalToolSpec = () => ({
  name: APPROVAL_TOOL,
  label: text.delegate.approvalLabel,
  description: toModel.approval.description,
  defaultActive: false,
  parameters: {
    type: "object",
    properties: {
      call: { type: "string", description: toModel.approval.call },
      reason: { type: "string", description: toModel.approval.reason },
    },
    required: ["call", "reason"],
  },
});

/** Events subscribed by the permission extension and its hidden-value tracker. */
export const PERMISSIONS_EVENTS = [
  "session_start", "turn_start", "context_with_system",
  "agent_end", "before_agent_start", "input", "message_start", "message_end",
  "session_before_compact", "session_before_tree", "context",
  "tool_call", "tool_result", "session_shutdown",
] as const;
