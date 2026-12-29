/**
 * What the gate and Approve for me tell permission diagnostics, as types, and nothing back: every way in returns nothing,
 * except `hear`, which gives the judgement's own input to be asked through. Light: it loads nothing that writes.
 */
import type { Decision } from "../../src/permissions/evaluate/types.ts";
import type { Judgement } from "../../src/permissions/delegate/judge.ts";
import type { Input, Save, Verdict } from "../../src/permissions/verdict-start.ts";
import type { GateContext, GateEvent } from "./gate.ts";
import type { Asking } from "./question.ts";

/** One step of Approve for me with one question. `input`: exactly what was made to be sent. `key`: what an answer is kept by. */
export type DelegateStep =
  | { state: "not-built"; why: "off" | "only-the-user" | "no-screen" | "rpc" }
  | { state: "built"; input: Record<string, unknown>; model: string; bar: string }
  | { state: "not-sent"; why: string }
  | { state: "sent"; key: string }
  | { state: "answered" | "failed"; judgement: Judgement }
  | { state: "reused"; key: string; judgement: Judgement };

/** What the gate decided, as its log has it. */
export interface Decided {
  decision: Decision; outcome: "allow" | "deny"; by?: string; answer?: string; judgement?: unknown; waited?: number; at: string;
}

export interface Witness {
  /** Before a judgement: its input, to be asked through. */
  hear(event: GateEvent, input: Input): Input;
  judged(event: GateEvent, context: GateContext, input: Input, verdict: Verdict): void;
  /** An error of this extension stood in the way of a judgement or a question. */
  failed(event: GateEvent, context: GateContext | undefined, decision: Decision): void;
  delegate(event: GateEvent, step: DelegateStep): void;
  shown(asking: Asking): void;
  /** The rules an answer stores. */
  saved(event: GateEvent, saves: readonly Save[]): void;
  decided(event: GateEvent, decided: Decided): void;
  /** Refused without a decision of the rules: the saved settings cannot be used. */
  paused(event: GateEvent): void;
}

/** Tells permission diagnostics, if they are on. Whatever becomes of it, the call goes on as without them. */
export function tellWitness(witness: (() => Witness | undefined) | undefined, tell: (witness: Witness) => void): void {
  if (!witness) return;
  try { const listening = witness(); if (listening) tell(listening); } catch { /* only what is collected is missing something */ }
}

/** Whose session this is. `because`: what says so; without it, nothing does. */
export interface Run { kind: "main" | "subagent" | "unknown"; because?: "screen" | "environment" | "same-process"; mode?: string; screen: boolean }

/** The sessions of this process that have a screen, shared by every copy of this extension it loads. */
const SCREENS = Symbol.for("pi-lot-pack.sessions-with-a-screen.v1");
const screens = (): Set<object> => ((globalThis as { [SCREENS]?: Set<object> })[SCREENS] ??= new Set());
/**
 * Whose session starts, as far as that can be told: pi-subagents marks the processes that run its children, and runs others
 * in the parent's own process, without a screen. A session without a screen that neither says so of may be anybody's.
 * Returns what ends it, too.
 */
export function sessionRun(context: { hasUI: boolean; mode?: string }, environment: NodeJS.ProcessEnv = process.env): { run: Run; end: () => void } {
  const open = screens();
  const base = { ...(context.mode === undefined ? {} : { mode: context.mode }), screen: context.hasUI };
  if (environment.PI_SUBAGENT_CHILD === "1") return { run: { kind: "subagent", because: "environment", ...base }, end: () => undefined };
  if (!context.hasUI) return { run: open.size ? { kind: "subagent", because: "same-process", ...base } : { kind: "unknown", ...base }, end: () => undefined };
  const mine = {};
  open.add(mine);
  return { run: { kind: "main", because: "screen", ...base }, end: () => { open.delete(mine); } };
}
