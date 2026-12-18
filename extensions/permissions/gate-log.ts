/**
 * What the gate writes and tells: a line in the log for each decision, and for each allowed call its result; a
 * line that waits for Approve for me's judgement.
 */
import type { AuditEntry, CommandRun } from "../../src/permissions/audit-log.ts";
import type { Decision, Facts, Reason } from "../../src/permissions/evaluate/types.ts";
import { rulesVersion } from "../../src/permissions/rules/store.ts";
import type { GateDependencies, GateEvent, Place } from "./gate.ts";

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
export function wholeSummary(event: GateEvent, facts: Facts): string {
  const input = event.input as { command?: unknown } | null | undefined;
  if (facts.tool === "bash" && typeof input?.command === "string") return input.command.trim();
  const target = facts.paths[0]?.raw;
  return target ? `${facts.tool} ${target}` : facts.tool;
}
export const summaryOf = (event: GateEvent, facts: Facts) => short(wholeSummary(event, facts), facts.tool === "bash" ? 400 : facts.tool.length + 201);

/** How many lines a command has, when more than one: the log keeps its summary cut short. */
export const linesOf = (event: GateEvent) => { const command = (event.input as { command?: unknown } | null | undefined)?.command; const count = typeof command === "string" ? command.trim().split("\n").length : 1; return count > 1 ? { lines: count } : {}; };

export const byOf = (reason: Reason): AuditEntry["by"] => (reason === "pass-mode" ? "pass" : reason.startsWith("user-") ? "rule" : "default");

export type GateLog = ReturnType<typeof createGateLog>;

export function createGateLog(dependencies: Pick<GateDependencies, "rules" | "log" | "debug" | "onRecorded" | "onAnswered">) {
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

  function record(at: ReturnType<typeof now>, event: GateEvent, decision: Decision, outcome: "allow" | "deny", by: AuditEntry["by"], answer?: string, delegate?: unknown, waited?: number): void {
    const kept = log.record({
      ...at, call: event.toolCallId, tool: decision.facts.tool, outcome, waited,
      decision: decision.kind, reason: decision.reason, by, answer, summary: wholeSummary(event, decision.facts), ...linesOf(event),
      paths: decision.facts.paths.map((path) => `${path.access}:${path.resolved}`),
      ...(decision.suggestion ? { suggestion: decision.suggestion, offered: [decision.suggestion, ...(decision.more ?? [])] } : {}),
      // Counted on the rule list: asked only where the user answered the question shown, which said so. A question not drawn
      // yet, one answered for another call, or a call let through again after an approval has no time waited.
      ...(by === "user" && waited !== undefined && decision.overruled?.length ? { overruled: [...decision.overruled] } : {}),
      ...(outcome === "allow" && decision.kind === "allow" && decision.allowedBy?.length ? { allowedBy: [...decision.allowedBy] } : {}),
      ...(delegate === undefined ? {} : { delegate }), ...(dependencies.debug?.() ? { input: event.input } : {}),
    });
    try { dependencies.onRecorded({ decision, outcome, by, answer, project: at.project, ...(kept ? { kept } : {}) }); } catch { /* a listener's failure is not ours */ }
  }

  /** An answer's line, written at once, or once Approve for me's judgement (`judging`) is in, which the line keeps. */
  function answered(at: ReturnType<typeof now>, event: GateEvent, decision: Decision, outcome: "allow" | "deny", by: AuditEntry["by"], answer: string | undefined, waited: number | undefined, judging: Promise<unknown> | undefined): void {
    let written = false;
    const write = (judgement?: unknown) => {
      if (written) return;
      written = true;
      record(at, event, decision, outcome, by, answer, judgement, waited);
      try { dependencies.onAnswered?.(); } catch { /* a listener's failure is not ours */ }
    };
    if (!judging) write();
    else {
      // The call goes on now; its line in the log follows once the model has answered or given up (four seconds at most).
      const pending: Promise<void> = judging.then(write, () => write()).finally(() => waiting.delete(pending));
      waiting.set(pending, () => write());
    }
  }
  /** An error of ours: the decision it stands for, written to the log under the call it was about. */
  function failure(event: GateEvent, place: Place, error: unknown): Decision {
    const tool = event.toolName;
    const decision: Decision = {
      kind: "ask", reason: tool === "bash" ? "no-command-rule" : "no-tool-rule", detail: `internal error: ${error instanceof Error ? error.message : String(error)}`,
      facts: { tool, paths: [], commands: [], network: false }, delegable: false,
    };
    log.record({ time: new Date().toISOString(), session: place.session, project: place.project, call: event.toolCallId, tool, outcome: "deny", decision: "error", reason: decision.reason, by: "error", summary: wholeSummary(event, decision.facts) });
    return decision;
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
