/**
 * What the model asked the user about, in this session: the calls Approve for me did not allow, which the
 * model may ask about; the very calls the user then allowed, which run once; and the calls the user allowed after
 * Approve for me refused them, which, refused again, are asked about at once.
 */
import { inputKey } from "../../src/permissions/delegate/judge.ts";
import type { GateEvent } from "./gate.ts";

export function createModelAsks(delivered: () => number) {
  /** Calls Approve for me did not allow in this session, by id, which the model may ask the user about; the latest few. */
  const refused = new Map<string, { event: GateEvent; found: readonly string[] }>();
  /**
   * Calls the user allowed when the model asked: the very same call, made again before the user's next message, runs
   * once; by the message it was allowed in.
   */
  const approved = new Map<string, { at: number; outside: boolean }>();
  /**
   * A command's `outsideReason` is a sentence for the user, taken off before it runs, and the model words it anew each
   * time: it is no part of the call. Whether it runs outside and its time limit are.
   */
  const callKey = (event: GateEvent) => {
    const { outsideReason: _said, ...run } = (event.input ?? {}) as Record<string, unknown>;
    return JSON.stringify([event.toolName, inputKey(event.toolName === "bash" ? run : event.input)]);
  };
  /** Calls the user allowed after Approve for me refused them, in this session: refused again, the user is asked at once; every run is still answered. */
  const overruled = new Set<string>();
  const heardKey = (event: GateEvent, cwd: string) => { const input = event.input as { command?: unknown } | null | undefined; return JSON.stringify([event.toolName, event.toolName === "bash" ? input?.command : inputKey(event.input), cwd]); };
  return {
    /** Approve for me refused this call: the model may ask the user about it. */
    refuse(event: GateEvent, found: readonly string[]): void {
      refused.set(event.toolCallId, { event, found });
      for (const id of [...refused.keys()].slice(0, Math.max(0, refused.size - 50))) refused.delete(id);
    },
    /** The refused call the model asks about, taken: it is asked about once. */
    take(call: string, hasUI: boolean): { event: GateEvent; found: readonly string[] } | "unknown" | "no-screen" {
      const held = refused.get(call);
      if (!held) return "unknown";
      if (!hasUI) return "no-screen";
      refused.delete(call);
      return held;
    },
    /** Whether the user allowed this call after Approve for me refused it. */
    overruled: (event: GateEvent, cwd: string) => overruled.has(heardKey(event, cwd)),
    /** The user took the yes back: what Approve for me says goes to the model again. */
    takeBack(event: GateEvent, cwd: string): void { overruled.delete(heardKey(event, cwd)); },
    /** The user said no when the model asked: an earlier yes for this call is taken back, used or not. */
    denied(event: GateEvent, cwd: string): void { overruled.delete(heardKey(event, cwd)); approved.delete(callKey(event)); },
    /** The user allowed it when the model asked: the very same call, made again, runs once. */
    allowed(event: GateEvent, cwd: string, outside: boolean): void {
      approved.set(callKey(event), { at: delivered(), outside });
      overruled.add(heardKey(event, cwd));
      for (const key of [...overruled].slice(0, Math.max(0, overruled.size - 200))) overruled.delete(key);
    },
    /**
     * The user's yes for this very call, used up: given before the latest message reached the model, it no longer
     * counts. Whatever the call is judged now, the allowance is not left for later.
     */
    pass(event: GateEvent): { outside: boolean } | undefined {
      const pass = approved.size ? approved.get(callKey(event)) : undefined;
      if (pass) approved.delete(callKey(event));
      return pass?.at === delivered() ? pass : undefined;
    },
    /** A new session: calls blocked or allowed in another are not this one's. */
    forget(): void { refused.clear(); approved.clear(); overruled.clear(); },
  };
}
