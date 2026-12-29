/**
 * The approve-for-me delegate: a classifier model, reached through Pi's model
 * registry, answers a question in the user's place (6b): `decide()` answers; an approval runs the call;
 * a no or a doubt is told to the model, not the user; a failure, or too little to go on, leaves the
 * question to the user. Its judgement is kept in the log.
 *
 * Nothing is sent unless the user agreed to what is sent and to whom, which is also the switch, the
 * session can ask the user and is not driven over RPC, and the question is open to it. Elsewhere nothing is sent: a
 * subagent's first message is its parent model's task, and an RPC client's words may be a program's, not the user's
 *. A run started with the flag `--approve-for-me` is the exception: there the agreement and the flag
 * together let it answer in print, JSON and RPC sessions, and the run's prompt counts as the user's words. The flag is
 * read from this extension's own runtime only, which Pi gives the command line's values and a subagent's session does
 * not get. Without the user's words of what they want, nothing is sent: no answer could approve. Nor is anything sent
 * about a command longer than what is sent of one: the answer would cover words the model did not get. It never throws
 * and never waits longer than four seconds.
 */
import { parseSkillBlock } from "@earendil-works/pi-coding-agent";

import { inputKey, onlyGoesOn, readAnswers, reasonOf, verdictOf, type Concern, type Judgement } from "../../src/permissions/delegate/judge.ts";
import type { Answering, DelegateSettings } from "../../src/permissions/delegate/settings.ts";
import { cutsCommand, stateFor } from "../../src/permissions/delegate/state.ts";
import type { Places } from "../../src/permissions/places.ts";
import { toModel } from "./model-copy.ts";
import type { AskRequest, GateContext, Place } from "./gate.ts";
import type { Asking } from "./question.ts";
import type { DelegateStep } from "./witness.ts";

export const DELEGATE_TIMEOUT = 4000;
export { DELEGATE_FLAG } from "./delegate-copy.ts";

/** The part of Pi's model registry the delegate uses. */
export interface ClassifierRegistry {
  findOfType(type: "classifier", provider: string, model: string): unknown;
  classify(model: unknown, context: { state: Record<string, unknown>; questions: Record<string, unknown> }, options?: { signal?: AbortSignal }): Promise<unknown>;
}

export interface DelegateDependencies {
  settings: () => DelegateSettings;
  level: () => string;
  /** The folders and names left out of what is sent, for the session's project. */
  places: (project: string) => Places;
  registry: (context: GateContext) => ClassifierRegistry | undefined;
  /** The user's latest message in the session, read only when a question goes to the model. */
  message: (context: GateContext) => string | undefined;
  /** Where a tool from an extension comes from and how it describes itself. */
  describe: (tool: string) => { source?: string; description?: string } | undefined;
  /** Whether the tool's annotations say `destructiveHint: true`. Not sent to the model. */
  destructive?: (tool: string) => boolean;
  /**
   * Whether this run was started with `--approve-for-me`, read from this extension's runtime each time: never
   * from state that other sessions in the process share. Absent: not started with it.
   */
  flagged?: () => boolean;
  /** Permission diagnostics, told each step as it is taken; never waited for, and an error in it changes nothing. */
  note?: (event: Asking["event"], step: DelegateStep) => void;
  timeoutMs?: number;
}

/** What the delegate did with a question when it answers (6b): run it, tell the model no, or leave it to the user. */
export interface Decided {
  verdict: "approve" | "refuse" | "human";
  judgement: Judgement;
}

/** Concerns that are no answer at all: the user is asked instead. */
const NO_ANSWER: readonly Concern[] = ["insufficient", "unavailable", "timeout", "failed", "invalid", "destructive", "too-long"];

/** What the delegate has cost in this session, for the status page. */
export interface Spent { asked: number; reused: number; failed: number; cost: number }

export function createDelegate(dependencies: DelegateDependencies) {
  const timeout = dependencies.timeoutMs ?? DELEGATE_TIMEOUT;
  /** Only a plain `true` counts: any other value, or a failure to read it, is off. */
  const flagged = () => { try { return dependencies.flagged?.() === true; } catch { return false; } };
  /** Judgements of this session by request; not a grant, and clearing it changes no rule. */
  let reuse = new Map<string, Promise<Judgement>>();
  let spent: Spent = { asked: 0, reused: 0, failed: 0, cost: 0 };

  /** One request to the model with one set of questions: its reply and cost, or why there is none. */
  async function request(registry: ClassifierRegistry | undefined, answering: Answering, state: Record<string, unknown>, questions: Record<string, unknown>, sent: () => void): Promise<{ result: unknown; paid?: number } | { concern: Concern; error?: string }> {
    let found: unknown;
    try { found = registry?.findOfType("classifier", answering.provider, answering.model); } catch { found = undefined; }
    if (!registry || !found) return { concern: "unavailable" };
    spent.asked++;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"timeout">((done) => { timer = setTimeout(() => { stop.abort(); done("timeout"); }, timeout); });
    try {
      const result = await Promise.race([Promise.resolve().then(() => { sent(); return registry.classify(found, { state, questions }, { signal: stop.signal }); }), late]);
      if (result === "timeout") return { concern: "timeout" };
      const cost = (result as { usage?: { cost?: { total?: unknown } } } | undefined)?.usage?.cost?.total;
      const paid = typeof cost === "number" && Number.isFinite(cost) && cost > 0 ? cost : undefined;
      if (paid) spent.cost += paid;
      return { result, ...(paid ? { paid } : {}) };
    } catch (error) {
      return { concern: "failed", ...(reasonOf(error) ? { error: reasonOf(error) } : {}) };
    } finally {
      clearTimeout(timer);
    }
  }

  /** The questions, in one request. */
  async function ask(registry: ClassifierRegistry | undefined, settings: DelegateSettings, answering: Answering, state: Record<string, unknown>, sent: () => void): Promise<Judgement> {
    const model = `${answering.provider}/${answering.model}`;
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    const failed = (concern: Concern, cost?: number, error?: string): Judgement => {
      spent.failed++;
      return { model, would: "ask", concerns: [concern], bar: settings.bar, evidence: "message", ms: ms(), ...(cost ? { cost } : {}), ...(error ? { error } : {}) };
    };
    const answer = await request(registry, answering, state, toModel.delegate.questions, sent);
    if ("concern" in answer) return failed(answer.concern, undefined, answer.error);
    const reading = readAnswers(answer.result);
    if (reading === "failed" || reading === "invalid") return failed(reading, answer.paid, reading === "failed" ? reasonOf((answer.result as { errorMessage?: unknown } | null | undefined)?.errorMessage) : undefined);
    return { model, ...verdictOf(reading, settings.bar), bar: settings.bar, evidence: "message", unrelated: reading.unrelated, answers: reading.answers, ms: ms(), ...(answer.paid ? { cost: answer.paid } : {}) };
  }

  /** What is sent about this question, with what the user said; `undefined` when nothing may be sent. */
  function prepare(request: AskRequest, context: GateContext, place: Place, note: (step: DelegateStep) => void) {
    const settings = dependencies.settings();
    const { answering } = settings;
    // RPC reports a UI, but its client may be a program or another agent, whose words would be taken for the user's.
    // The flag of this run says the prompt is the user's: then print, JSON and RPC sessions are answered too.
    const asksUser = context.hasUI && context.mode !== "rpc";
    if (!answering || !request.delegable || !(asksUser || flagged())) {
      note({ state: "not-built", why: !answering ? "off" : !request.delegable ? "only-the-user" : context.hasUI ? "rpc" : "no-screen" });
      return undefined;
    }
    const described = request.tool === "bash" ? undefined : dependencies.describe(request.tool);
    // The user's latest message is always sent while it answers: without it nothing could approve.
    const message = dependencies.message(context);
    const places = dependencies.places(place.project);
    const command = request.tool === "bash" ? request.whole ?? request.summary : undefined;
    const state = stateFor({
      tool: request.tool, reason: request.reason, level: dependencies.level(), cwd: request.cwd, facts: request.facts,
      ...(command === undefined ? { input: request.input } : { command }), ...described,
    }, message, places);
    note({ state: "built", input: state, model: `${answering.provider}/${answering.model}`, bar: settings.bar });
    // Without the user's words nothing could approve: nothing is sent, and the question is the user's.
    const evidence = state.user_request !== undefined && !onlyGoesOn(message) ? "message" as const : "insufficient" as const;
    return { settings, answering, state, evidence, tooLong: command !== undefined && cutsCommand(command, places), registry: dependencies.registry(context) };
  }

  /**
   * What a judgement was about: all that the model was sent, and the call as it is on this computer, because what is sent
   * is cut and has secrets hidden, so two calls may look alike there: its input, what it reaches, its tool, and where its
   * question said that it runs. The user's message is not part of it: the same call is the same request, whatever was said
   * in between. It stays in this session: it is not sent, and not in the log.
   */
  function keyOf(answering: Answering, state: Record<string, unknown>, cwd: string, { v, q }: Pick<Asking, "v" | "q">): string {
    const { user_request: _message, ...sent } = state;
    return inputKey([answering.provider, answering.model, sent, cwd, v.call.tool, v.call.input !== undefined, v.call.input ?? null, v.terms(), q.notice, q.contained, q.kept]);
  }

  /** The judgement of this request in this session, asked once; a failure is no conclusion and is asked again. */
  function once(key: string, judge: () => Promise<Judgement>, settings: DelegateSettings): Promise<Judgement> {
    const earlier = reuse.get(key);
    // A reused judgement is read again at the bar in force now.
    if (earlier) return earlier.then((judgement) => { spent.reused++; return { ...judgement, bar: settings.bar, ...verdictOf({ unrelated: judgement.unrelated!, answers: judgement.answers! }, settings.bar), ms: 0, cost: undefined, reused: true as const }; });
    const table = reuse;
    const judging = judge();
    table.set(key, judging);
    void judging.then((judgement) => { if (judgement.answers === undefined) table.delete(key); });
    return judging;
  }

  /**
   * The judgement of this question, and whom to tell once it is there; `undefined` when nothing may be sent. Whoever waits
   * for it tells: a promise beside it would have an error nobody takes.
   */
  function judge(request: AskRequest, context: GateContext, place: Place, asking: Pick<Asking, "v" | "q" | "event">): { judging: Promise<Judgement>; tell?: (judgement: Judgement) => void } | undefined {
    const note = (step: DelegateStep) => { try { dependencies.note?.(asking.event, step); } catch { /* only what is collected is missing something */ } };
    const prepared = prepare(request, context, place, note);
    if (!prepared) return undefined;
    const { settings, answering, state, evidence, tooLong, registry } = prepared;
    /** Nothing is sent: the user answers, and the question says why. */
    const unsent = (concern: Concern): { judging: Promise<Judgement> } => {
      spent.failed++;
      note({ state: "not-sent", why: concern });
      return { judging: Promise.resolve({ model: `${answering.provider}/${answering.model}`, would: "ask", concerns: [concern], bar: settings.bar, evidence, ms: 0 }) };
    };
    // A tool that says it may delete or overwrite data is the user's to answer, whatever the model would say: nothing is
    // sent. Its rules and "always allow" apply before any question, so an allowed tool is not asked about.
    // A check that fails is no reason to send it: the user answers.
    let marked: boolean;
    try { marked = dependencies.destructive?.(request.tool) === true; } catch { marked = true; }
    if (marked) return unsent("destructive");
    if (tooLong) return unsent("too-long");
    if (evidence === "insufficient") return unsent("insufficient");
    const key = keyOf(answering, state, request.cwd, asking);
    let mine = false;
    const judging = once(key, () => { mine = true; return ask(registry, settings, answering, state, () => note({ state: "sent", key })); }, settings);
    return { judging, tell: (judgement) => note(mine ? { state: judgement.answers ? "answered" : "failed", judgement } : { state: "reused", key, judgement }) };
  }

  return {
    /**
     * Switched on (6b): the delegate answers this question, once per request in the session. `undefined` when it does
     * not take the question. Never rejects.
     */
    decide(request: AskRequest, context: GateContext, place: Place, asking: Pick<Asking, "v" | "q" | "event">): Promise<Decided> | undefined {
      const judged = judge(request, context, place, asking);
      return judged?.judging.then((judgement): Decided => {
        judged.tell?.(judgement);
        return { judgement, verdict: judgement.would === "approve" ? "approve" : judgement.concerns?.some((concern) => NO_ANSWER.includes(concern)) ? "human" : "refuse" };
      });
    },
    /** A new session starts without earlier judgements. */
    forget(): void { reuse = new Map(); },
    spent: (): Spent => ({ ...spent }),
  };
}

/** Pi puts a skill started with `/skill:name` in front of what the user wrote: that text is a file's, not the user's words. */
function wordsOf(text: string): string {
  const skill = parseSkillBlock(text);
  return skill ? toModel.delegate.skillStarted(skill.name, skill.userMessage) : text;
}

/** The text of the user's latest message in the session, an extension's left out; `undefined` when there is none or it cannot be read. */
export function latestMessage(session: { getBranch?: () => readonly unknown[] } | undefined, fromExtension: (message: { timestamp?: unknown }) => boolean = () => false): string | undefined {
  try {
    const entries = session?.getBranch?.() ?? [];
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index] as { type?: string; message?: { role?: string; content?: unknown; timestamp?: unknown } };
      if (entry?.type !== "message" || entry.message?.role !== "user" || fromExtension(entry.message)) continue;
      const { content } = entry.message;
      if (typeof content === "string") return wordsOf(content);
      if (Array.isArray(content)) return wordsOf(content.flatMap((part: { type?: string; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n"));
      return undefined;
    }
  } catch { /* no message, then */ }
  return undefined;
}
