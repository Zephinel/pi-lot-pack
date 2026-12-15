/** Names and the ask-for-approval tool's definition, shared by the permission extension's modules. */
import { text } from "./copy.ts";
import { APPROVAL_TOOL, toModel } from "./model-copy.ts";

/** The type of the message that takes the user's note to the model. */
export const NOTE_MESSAGE = "permissions-note";
export const STATUS_KEY = "permissions";
/**
 * The status of each part, where Super Footer draws them apart: the mode keeps `STATUS_KEY`. Pi and Super Footer sort
 * statuses by key, so these come in the order of the one line.
 */
export const STATUS_KEYS = { delegate: "permissions-delegate", problems: "permissions-problems", reading: "permissions-reading", sandbox: "permissions-sandbox" } as const;
/** While Approve for me takes long and no box can show it: a status of its own, which no other part writes. */
export const DECIDING_KEY = "permissions-deciding";

/** The ask-for-approval tool's definition. */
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
