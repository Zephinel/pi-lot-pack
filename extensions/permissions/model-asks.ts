/**
 * What the model asked the user about, in this session: the calls Approve for me did not allow, which the
 * model may ask about; the very calls the user then allowed, which run once; and the calls the user allowed after
 * Approve for me refused them, which, refused again, are asked about at once.
 */
import { inputKey } from "../../src/permissions/delegate/judge.ts";
import type { Verdict } from "../../src/permissions/verdict-start.ts";
import type { GateEvent } from "./gate.ts";

/** The user's own yes to a question that was shown, with the verdict it was shown by and the note added to it. */
export type UserYes = { kind: "yes"; verdict: Verdict; note?: string };

export function createModelAsks(delivered: () => number) {
  /** Calls Approve for me did not allow in this session, by id, which the model may ask the user about; the latest few. */
  const refused = new Map<string, { event: GateEvent; found: readonly string[] }>();
  /**
   * Calls the user allowed when the model asked, one verdict for each yes: the very same call, made again before the user's
   * next message, runs once for each. What a yes was for is checked against its verdict when the call comes (`compare`).
   */
  const approved = new Map<string, Verdict[]>();
  /** The first lookup for each event: its claimed key, or null if it claimed nothing. */
  const seen = new WeakMap<GateEvent, string | null>();
  /** Answers held by events, grouped by the key a no revokes. */
  const taken = new Map<string, WeakMap<GateEvent, Verdict>>();
  let message = delivered();
  function current() {
    const at = delivered();
    if (at !== message) { approved.clear(); taken.clear(); message = at; }
    return approved;
  }
  /**
   * A command's `outsideReason` is a sentence for the user, taken off before it runs, and the model words it anew each
   * time: it is no part of the call. Whether it runs outside and its time limit are.
   */
  const callKey = (event: GateEvent, cwd: string) => {
    const { outsideReason: _said, ...run } = (event.input ?? {}) as Record<string, unknown>;
    return JSON.stringify([cwd, event.toolName, inputKey(event.toolName === "bash" ? run : event.input)]);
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
    /** The user said no to this call, whoever asked: every earlier yes for it is taken back. */
    denied(event: GateEvent, cwd: string): void { overruled.delete(heardKey(event, cwd)); const key = callKey(event, cwd); approved.delete(key); taken.delete(key); },
    /** The user allowed it when the model asked: the very same call, made again, runs once. */
    allowed(event: GateEvent, cwd: string, yes: UserYes): void {
      const key = callKey(event, cwd);
      const list = current().get(key);
      if (list) list.push(yes.verdict);
      else approved.set(key, [yes.verdict]);
      overruled.add(heardKey(event, cwd));
      for (const key of [...overruled].slice(0, Math.max(0, overruled.size - 200))) overruled.delete(key);
    },
    /** Takes the earliest fitting yes on first judgement, dropping stale answers. Later judgements can only reuse that yes while it still fits. */
    pass(event: GateEvent, cwd: string, fits: (v: Verdict) => boolean): Verdict | undefined {
      current();
      const prior = seen.get(event);
      if (prior !== undefined) {
        const held = prior === null ? undefined : taken.get(prior);
        const mine = held?.get(event);
        if (mine && fits(mine)) return mine;
        held?.delete(event);
        return undefined;
      }
      seen.set(event, null);
      if (!approved.size) return undefined;
      const key = callKey(event, cwd);
      const list = approved.get(key);
      if (!list) return undefined;
      const live = list.filter(fits);
      const first = live.shift();
      if (live.length) approved.set(key, live);
      else approved.delete(key);
      if (first) { const held = taken.get(key) ?? new WeakMap<GateEvent, Verdict>(); seen.set(event, key); held.set(event, first); taken.set(key, held); }
      return first;
    },
    /** A new session: calls blocked or allowed in another are not this one's. */
    forget(): void { refused.clear(); approved.clear(); taken.clear(); overruled.clear(); },
  };
}
