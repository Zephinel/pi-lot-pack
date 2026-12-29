/**
 * What the gate writes and tells: a line in the log for each decision, and for each allowed call its result; a
 * line that waits for Approve for me's judgement.
 */
import type { AuditEntry, CommandRun } from "../../src/permissions/audit-log.ts";
import { spokenUse } from "../../src/permissions/evaluate/need.ts";
import type { Decision, Facts } from "../../src/permissions/evaluate/types.ts";
import { rulesVersion } from "../../src/permissions/rules/store.ts";
import { wholeCallSummary } from "../../src/permissions/verdict-start.ts";
import type { GateDependencies, GateEvent, Place } from "./gate.ts";
import { tellWitness } from "./witness.ts";

/**
 * What a question is about, as this extension tells it on Pi's event bus (`permissions:question`): the program or the
 * tool, never the command, which can hold a key in places no masking knows. `program` is empty when the line has no
 * plain program name.
 */
export type Asked = { kind: "command"; program: string } | { kind: "tool"; tool: string } | { kind: "site"; host: string };

export function asked(facts: Pick<Facts, "tool" | "commands">): Asked {
  if (facts.tool !== "bash") return { kind: "tool", tool: facts.tool };
  const first = facts.commands[0]?.words[0] ?? "";
  const program = first.slice(first.lastIndexOf("/") + 1);
  return { kind: "command", program: /^[\w.+-]{1,64}$/.test(program) ? program : "" };
}

const short = (text: string, max = 400) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The call, whole: the log hides its secrets before it cuts it. */
const wholeSummary = (event: GateEvent, facts: Facts) => wholeCallSummary({ tool: event.toolName, input: event.input }, facts);
export const summaryOf = (event: GateEvent, facts: Facts) => short(wholeSummary(event, facts), facts.tool === "bash" ? 400 : facts.tool.length + 201);

/** How many lines a command has, when more than one: the log keeps its summary cut short. */
export const linesOf = (event: GateEvent) => { const command = (event.input as { command?: unknown } | null | undefined)?.command; const count = typeof command === "string" ? command.trim().split("\n").length : 1; return count > 1 ? { lines: count } : {}; };

export type GateLog = ReturnType<typeof createGateLog>;

export function createGateLog(dependencies: Pick<GateDependencies, "rules" | "log" | "debug" | "onRecorded" | "onAnswered" | "witness">) {
  const { rules, log } = dependencies;
  /** Log entries waiting for the delegate's judgement, and how to write each at once without it. */
  const waiting = new Map<Promise<void>, () => void>();
  /**
   * The calls allowed and waiting for Pi's result, by call id, with when they were allowed: the nearest Pi tells of a
   * start for any tool, since its `tool_execution_start` comes before the question. A call another extension blocks after
   * this one, or one Pi drops when stopped, gets no result: forgotten when the run ends (`runEnded`).
   */
  const running = new Map<string, { started: number; session?: string }>();

  /** When and where a decision was made; taken when it is made, also if it is written later. */
  const now = (place: Place) => { const snapshot = rules.current(); return { time: new Date().toISOString(), session: place.session, project: place.project, rules: rulesVersion(snapshot) }; };

  /** A decision as it is made: told at once, and its line in the log. */
  function record(at: ReturnType<typeof now>, event: GateEvent, decision: Decision, outcome: "allow" | "deny", by: AuditEntry["by"], answer?: string, delegate?: unknown, waited?: number): void {
    tellWitness(dependencies.witness, (witness) => witness.decided(event, { decision, outcome, by, answer, judgement: delegate, waited, at: at.time }));
    write(at, event, decision, outcome, by, answer, delegate, waited);
  }
  function write(at: ReturnType<typeof now>, event: GateEvent, decision: Decision, outcome: "allow" | "deny", by: AuditEntry["by"], answer?: string, delegate?: unknown, waited?: number): void {
    const kept = log.record({
      ...at, call: event.toolCallId, tool: decision.facts.tool, outcome, waited,
      decision: decision.kind, reason: decision.reason, by, answer, summary: wholeSummary(event, decision.facts), ...linesOf(event),
      paths: decision.facts.paths.map((path) => `${spokenUse(path.access)}:${path.resolved}`),
      ...(decision.suggestion ? { suggestion: decision.suggestion, offered: [decision.suggestion, ...(decision.more ?? [])] } : {}),
      // Counted on the rule list: asked only where the user answered the question shown, which said so. A question not drawn
      // yet, or a call let through again after an approval, has no time waited.
      ...(by === "user" && waited !== undefined && decision.overruled?.length ? { overruled: [...decision.overruled] } : {}),
      ...(outcome === "allow" && decision.kind === "allow" && decision.allowedBy?.length ? { allowedBy: [...decision.allowedBy] } : {}),
      ...(delegate === undefined ? {} : { delegate }), ...(dependencies.debug?.() ? { input: event.input } : {}),
    });
    try { dependencies.onRecorded({ decision, outcome, by, answer, project: at.project, ...(kept ? { kept } : {}) }); } catch { /* a listener's failure is not ours */ }
  }

  /**
   * An answer's line, written at once, or once Approve for me's judgement (`judging`) is in, which the line keeps. `known`:
   * the judgement where it was there before the answer; permission diagnostics are told now, before the call goes on.
   */
  function answered(at: ReturnType<typeof now>, event: GateEvent, decision: Decision, outcome: "allow" | "deny", by: AuditEntry["by"], answer: string | undefined, waited: number | undefined, judging: Promise<unknown> | undefined, known: unknown): void {
    tellWitness(dependencies.witness, (witness) => witness.decided(event, { decision, outcome, by, answer, judgement: known, waited, at: at.time }));
    let written = false;
    const line = (judgement?: unknown) => {
      if (written) return;
      written = true;
      write(at, event, decision, outcome, by, answer, judgement, waited);
      try { dependencies.onAnswered?.(); } catch { /* a listener's failure is not ours */ }
    };
    if (!judging) line();
    else {
      // The call goes on now; its line in the log follows once the model has answered or given up (four seconds at most).
      const pending: Promise<void> = judging.then(line, () => line()).finally(() => waiting.delete(pending));
      waiting.set(pending, () => line());
    }
  }
  /** An error of ours, under the call it was about: `decision`, which stands for it (`failureDecision`). */
  function failure(event: GateEvent, place: Place, decision: Decision): void {
    tellWitness(dependencies.witness, (witness) => witness.failed(event, undefined, decision));
    log.record({ time: new Date().toISOString(), session: place.session, project: place.project, call: event.toolCallId, tool: event.toolName, outcome: "deny", decision: "error", reason: decision.reason, by: "error", summary: wholeSummary(event, decision.facts) });
  }

  return {
    now, record, answered, failure,
    /** A call allowed now waits for Pi's result. */
    ran(event: GateEvent, place: Place): void { running.set(event.toolCallId, { started: Date.now(), ...(place.session === undefined ? {} : { session: place.session }) }); },
    /** Resolves when no log entry waits for the delegate's judgement any more. */
    idle: async (): Promise<void> => { while (waiting.size) await Promise.all(waiting.keys()); },
    /** Pi is closing: what still waits for the delegate is written now, without its judgement. */
    writeWaiting(): void { for (const write of [...waiting.values()]) write(); },
    /**
     * Pi's result of a call: its line in the log, for a call this allowed. `run`: what the sandbox's bash knows of
     * it, which knows better when it started. Only queues.
     */
    finished(id: string, error: boolean, run?: { started: number; command: CommandRun }): void {
      const call = running.get(id);
      if (!call) return;
      running.delete(id);
      const ended = Date.now();
      const started = run?.started ?? call.started;
      log.record({ kind: "result", time: new Date(ended).toISOString(), started: new Date(started).toISOString(), ms: Math.max(0, ended - started), ...(call.session === undefined ? {} : { session: call.session }), call: id, error, ...(run ? { command: run.command } : {}) });
    },
    /** Pi's run is over: a call allowed in it and not told of again never ran. */
    runEnded(): void { running.clear(); },
  };
}
