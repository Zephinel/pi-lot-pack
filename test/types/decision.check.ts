// Compile-time checks, run by `npm run typecheck`: what the types must refuse (structural review 15.6).
import type { Decision } from "../../src/permissions/evaluate/types.ts";

const facts = { tool: "bash", paths: [], commands: [], scriptsAsked: [], network: false };
const suggestion = { kind: "command", prefix: ["npm", "test"] } as const;

// 15.6-1: a question that can only be answered once carries nothing an answer could remember.
// @ts-expect-error a once-only decision has no suggestion
export const once: Decision = { kind: "ask", reason: "secret-guess", detail: "", facts, delegable: false, once: true, suggestion };
// @ts-expect-error nor alternatives
export const alternatives: Decision = { kind: "ask", reason: "secret-guess", detail: "", facts, delegable: false, once: true, alternatives: [suggestion] };
export const remembering: Decision = { kind: "ask", reason: "no-command-rule", detail: "", facts, delegable: true, suggestion };
