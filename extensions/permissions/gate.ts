/**
 * The permission gate: one tool call in, "let it run" or "block it" out.
 *
 * Allow and deny return synchronously; only a question is asynchronous. It never throws or rejects: an internal
 * error becomes a question, or a refusal where nobody can be asked; one inside a question, a block. It imports no UI module; who
 * answers a question is a list of responders handed in by the adapter.
 */
import type { AuditEntry, AuditLog } from "../../src/permissions/audit-log.ts";
import type { Catalog } from "../../src/permissions/catalog.ts";
import type { NotSaved } from "../../src/permissions/storage/document.ts";
import type { Decision, Environment, Rules, Suggestion } from "../../src/permissions/evaluate/types.ts";
import type { RuleInput, RulesStore } from "../../src/permissions/rules/store.ts";
import { ruleKey } from "../../src/permissions/rules/model.ts";
import type { Told } from "../../src/permissions/system-error.ts";
import { failureDecision, type Binding, type Box, type Input, type Item, type Occasion, type SessionOffer, type Verdict } from "../../src/permissions/verdict-start.ts";

let core: typeof import("../../src/permissions/verdict.ts") | undefined;
let loadingEvaluate: Promise<void> | undefined;
/** Preloads the decision core in the background (at session start) so tool calls stay synchronous. */
export function preloadEvaluate(): Promise<void> {
  return (loadingEvaluate ??= import("../../src/permissions/verdict.ts").then((loaded) => { core = loaded; }));
}
import { blocked, refusedByDelegate, toModel } from "./model-copy.ts";
import type { Decided } from "./delegate.ts";
import { TypingUnknown } from "../shared/typing.ts";
import { ruleFor, text, type Choice } from "./copy.ts";
import { asked, createGateLog, type Asked } from "./gate-log.ts";
import { createModelAsks, type UserYes } from "./model-asks.ts";
import { tellWitness, type Witness } from "./witness.ts";
import { offer, overruledRule, question, warn, type Answer, type AskRequest, type Asking, type ToUser } from "./question.ts";

export type { Answer, AskRequest } from "./question.ts";

export interface GateEvent {
  toolName: string;
  input: unknown;
  toolCallId: string;
  /** Set when a script issued the call. */
  parentToolCallId?: string;
}

export interface GateContext {
  cwd: string;
  hasUI: boolean;
  mode?: string;
  ui?: unknown;
  signal?: AbortSignal;
  /** Pi's own way to stop the turn, as Esc does in Pi. */
  abort?: () => void;
}

export type GateResult = { block: true; reason: string; terminate?: boolean } | undefined;
type Block = NonNullable<GateResult>;
/** How a question ended. Only the user's own answer makes a `yes` or a `no`; `settled`: something else lets the call run now. */
type End = UserYes | { kind: "no"; block: Block } | { kind: "blocked"; block: Block } | { kind: "settled" };
const ordinary = (result: GateResult): End => result ? { kind: "blocked", block: result } : { kind: "settled" };
const forPi = (end: End): GateResult => "block" in end ? end.block : undefined;

/** Where a call is judged: the session and its project, known once the session's files are read. */
export interface Place {
  /** Undefined for a session Pi does not keep. */
  session?: string;
  project: string;
}

/** Returns `undefined` to pass the question on to the next responder. */
export type Responder = (request: AskRequest, context: GateContext) => Promise<Answer | undefined>;

export interface GateDependencies {
  rules: RulesStore;
  catalog: Catalog;
  log: AuditLog;
  /**
   * How many messages the user has written: what lasts "until the user's next message" records the one it began in,
   * and ends when this moves on, without anyone having to end it.
   */
  message: () => number;
  environment: (cwd: string) => Environment;
  /** Tried in order. Phase 2 has one: the person at the keyboard. */
  responders: readonly Responder[];
  /** Given every decision as it is recorded, to count what the user allows once (habits). Must return at once. */
  /** `kept`: the entry as the log keeps it, its secrets hidden. */
  onRecorded: (recorded: { decision: Decision; outcome: "allow" | "deny"; by: AuditEntry["by"]; answer?: string; project: string; kept?: AuditEntry }) => void;
  /** Told after a question was answered; the answer is in the log by then. */
  onAnswered?: () => void;
  /** Whether a question about this tool offers to look at its code: it is a habit, can be looked at, and was not yet. Must answer at once. */
  lookOffer?: (tool: string) => boolean;
  /** The user chose to look at the tool's code: its one question comes next, before any other question. */
  onLook?: (context: GateContext, tool: string) => Promise<unknown>;
  /**
   * Told when a question is shown to the user, with the program or tool it is about (`asked`), never the command: the
   * extension says it on Pi's event bus (`index.ts`), where a notifier may show it on the desktop or give it to a command.
   */
  asking?: (what: Asked) => void;
  /** Told when an answer saved a rule in the place of one saved while its question was open. */
  onReplaced?: (context: GateContext) => void;
  /** Told once when an answer could not be saved. */
  onSaveFailed?: (context: GateContext, error: NotSaved | undefined) => void;
  /** A tool's rule an answer saved for the project or for good: the user's decision about the tool. */
  onToolDecided?: (tool: string) => void;
  debug?: () => boolean;
  /**
   * Approve for me, switched on (6b): it answers a question open to it before the user is asked. `undefined` when it
   * does not take the question. An approval runs the call; a no is told to the model; no answer asks the user. `asking`:
   * the call as it was judged, which tells an earlier answer for the same call from one for another. It is not sent.
   */
  delegate?: (request: AskRequest, context: GateContext, place: Place, asking: Pick<Asking, "v" | "q" | "event">) => Promise<Decided> | undefined;
  /**
   * While Approve for me decides and it is this call's turn on screen, what the user sees: `answerMyself` stops
   * the wait, and the question is asked. Returns what closes it; `undefined` when nothing is shown.
   */
  thinking?: (request: AskRequest, context: GateContext, answerMyself: () => void) => (() => void) | undefined;
  /**
   * The screen one question is shown on, from the wait for Approve for me to the answer, and what ends it: the wait,
   * the question and the box to say why take each other's place without Pi's editor showing between.
   * `coming`: the question is shown next; until then it only waits, and the screen is not kept for it.
   */
  screen?: (context: GateContext) => { context: GateContext; end(): void; coming?(): void };
  /** The sandbox as it is now for this call: read anew each time it is asked for. Without it, there is none. Must answer at once. */
  box?: (event: GateEvent) => Box;
  /** Where the sandbox runs this call when it starts. The first that is said about it holds. */
  record?: (id: string, binding: Binding) => void;
  /**
   * The user chose it for the session: put in place, and the sandbox as it then is for this call, which stays the call it
   * was when this began.
   */
  activate?: (choice: SessionOffer, event: GateEvent) => Promise<Box>;
  /** Why a call chosen to run in the sandbox cannot run in it. */
  whyNotRun?: () => Told;
  /** Every message that reached the model, the user's or not: a one-time yes ends with the next one. */
  delivered: () => number;
  /** The user's note for the model with a yes to this one call: `call` names it, shortened as the log has it. */
  onNote?: (event: GateEvent, call: string, note: string) => void;
  /** Told when the user said no to a question, in any of its ways. `pauses`: the no is also about what the sandbox takes over. */
  onDenied?: (event: GateEvent, pauses: boolean) => void;
  /** How often the user allowed what this suggestion covers one call at a time, as the log shows. Must answer at once. */
  habit?: (suggestion: Suggestion, project: string) => number;
  /** Allows of calls asked about only because of variables outside the whitelist, by name. */
  assignable?: { count(name: string): number; add(names: readonly string[]): void };
  /**
   * Permission diagnostics, while the user has them on: told what happens, and gives nothing back that a decision could
   * follow from. Must return at once. An error in it changes nothing (`tellWitness`).
   */
  witness?: () => Witness | undefined;
}

/** The answers that let the call run. */
const ALLOWS: ReadonlySet<Answer["choice"]> = new Set<Choice>(["once", "session", "always", "scripts", "look", "assignable", "sandbox", "folders"]);

/** The most of the model's reason a question about a refused call shows: two short sentences. */
const APPROVAL_REASON = 300;

/** Where nothing says how the sandbox is, there is none. */
const noSandboxBox = (level: Rules["level"]): Box => ({
  level, own: false, mac: false, enabled: false, live: false, paused: false, holdsAll: false, closesSecrets: false, useInPass: false, folders: false, readOnly: false, listed: false, belowClosed: () => false,
});

/**
 * What an answer may do follows from the question shown, here and nowhere else: an answer that allows is one of the items
 * shown; a no, in any of its ways, can always be given, as the prompt always offers it. One not given by the user allows
 * once or says no, and never makes a rule. Any other answer is none: the next responder is asked.
 */
const NO: ReadonlySet<Answer["choice"]> = new Set(["deny", "deny-stop", "cancel"]);
const valid = (items: readonly Item[], answer: Answer) => NO.has(answer.choice)
  || (items.some((item) => item.choice === answer.choice) && (answer.by === "user" || answer.choice === "once"));

/** What a rule decides, to tell one that replaces another from one that is the same. */
const effectOf = (rule: RuleInput) => ("decision" in rule ? rule.decision : "access" in rule ? rule.access : "");

export function createGate(dependencies: GateDependencies) {
  const { rules, catalog } = dependencies;
  const records = createGateLog(dependencies);
  const { now, record, failure } = records;
  /** Questions wait their turn; one prompt is on screen at a time. Only `inLine` touches the line. */
  let queue: Promise<unknown> = Promise.resolve();
  /** What goes before all that wait: what the user just asked for in an answer. */
  let ahead: (() => Promise<unknown>) | undefined;
  /** The one way to wait for a turn: `run` has the screen until it resolves, after what goes ahead of it. */
  function inLine<T>(run: () => T | Promise<T>): Promise<T> {
    const turn = queue.then(() => {
      const before = ahead;
      ahead = undefined;
      // One that fails takes nobody's turn away.
      return before ? Promise.resolve().then(before).then(() => run(), () => run()) : run();
    });
    queue = turn.catch(() => undefined);
    return turn;
  }
  /** An answer's own question comes next: called before the answer's turn is given on, so before any that waits. */
  function next(run: () => Promise<unknown>): void { ahead = run; void inLine(() => undefined); }
  /** For a question's screen: what tells it that the question is shown next, once its turn has come (`screen.ts`). */
  const showsNext = new WeakMap<GateContext, () => void>();
  let saveFailureTold = false;
  /** The user stopped the turn (Deny and stop, Esc): questions still waiting in it are refused without being shown, until the user's next message. */
  let stoppedAt: number | undefined;
  const stopped = () => stoppedAt === dependencies.message();
  /** Pi stopped this call itself (its signal): nobody is asked about it any more, and no answer for it is used. */
  const callOver = (context: GateContext) => context.signal?.aborted === true;
  /** What the model asked the user about, and the user's answers to it. */
  const asks = createModelAsks(() => dependencies.delivered());
  /** Calls whose unlisted search the user allowed (`unseenAllowed`). */
  const unseen = new Set<string>();

  /**
   * A hard gate: it keeps the user's own deny rules: saved settings
   * that cannot be used (unreadable, failing their check, gone, or of a newer format) are neither replaced by the copy nor
   * by the defaults, which hold none of them. What the user sees: the call is refused with this reason, a notice once, and
   * the status line while it lasts. Recovery: /permissions, which offers the backup or a fresh start (or, for a newer
   * format, says to use a matching version). Looked at wherever a call can go on: in `settle`, and where an answer given
   * while the rules were read again would let it run.
   */
  function pausedNow(): GateResult | undefined {
    const paused = rules.current().paused;
    return paused ? { block: true, reason: text.entry.paused(paused) } : undefined;
  }

  /** The allow rule of the user's that held for a command still refused, as a refusal names it to the model. */
  function overruledName(v: Verdict, context: GateContext): string | undefined {
    const rule = overruledRule(v.decision, v.entries);
    return rule && ruleFor(rule, dependencies.environment(context.cwd).home);
  }

  const callOf = (event: GateEvent) => ({ tool: event.toolName, input: event.input });
  const boxNow = (event: GateEvent) => dependencies.box?.(event) ?? noSandboxBox(rules.current().rules.level);
  const look = (tool: string) => dependencies.lookOffer?.(tool) === true;
  const count = (name: string) => dependencies.assignable?.count(name) ?? 0;
  /** What a judgement of this call follows from, now. */
  const inputNow = (event: GateEvent, context: GateContext, occasion: Occasion): Input => {
    const snapshot = rules.current();
    const identity = catalog.identify(event.toolName);
    return { call: callOf(event), snapshot, env: dependencies.environment(context.cwd), ...(identity ? { identity } : {}), box: boxNow(event), occasion, look, count };
  };
  const tell = (work: (witness: Witness) => void) => tellWitness(dependencies.witness, work);
  /** The verdict on a call as things are now. */
  const judge = (event: GateEvent, context: GateContext, occasion: Occasion = "call"): Verdict => {
    let input = inputNow(event, context, occasion);
    tell((witness) => { input = witness.hear(event, input); });
    const v = core!.judgeCall(input);
    tell((witness) => witness.judged(event, context, input, v));
    return v;
  };

  /** Lets a call through: into the sandbox as it is now, or outside it. `told`: whether a question said that it runs outside. */
  function letThrough(event: GateEvent, v: Verdict, told?: boolean): void {
    try { dependencies.record?.(event.toolCallId, v.binding(boxNow(event), told)); } catch { /* where it runs is then as nobody said */ }
  }

  async function respond(asking: Asking): Promise<Answer> {
    const { request, context } = asking;
    let failed = false;
    for (const responder of dependencies.responders) {
      try {
        const answer = await responder(request, context);
        if (answer && valid(asking.q.items, answer)) return answer;
      } catch (error) {
        // Whether the user is typing could not be told: no question is shown at all, and the call is blocked.
        if (error instanceof TypingUnknown) throw error;
        /* this responder could not answer: the next one may */
        failed = true;
      }
    }
    // None answered. When one failed, the question was not shown: nobody cancelled it.
    return { choice: "cancel", by: failed ? "error" : "user" };
  }

  /**
   * Approve for me answers first, when it is on; the user's own question to the model's ask never goes back to it.
   * A call that runs outside the sandbox, by the model's ask or always, is judged as without the sandbox, by Approve for
   * me too (as Codex's Guardian judges an escalated command); the model's reason is not sent to it.
   * `undefined` when it is not asked; `wait` when it took the question: its answer, or `undefined` once the user chose to
   * answer or stopped the turn.
   */
  function consult(asking: Asking): { answered?: Promise<Decided | undefined>; wait?: Promise<Decided | undefined> } | undefined {
    const { request, context, place } = asking;
    if (asking.q.speaker !== "delegate-first") tell((witness) => witness.delegate(asking.event, { state: "not-built", why: "only-the-user" }));
    if (!asking.q.consultable || !dependencies.delegate) return undefined;
    if (asking.q.speaker !== "delegate-first") return {};
    let deciding: Promise<Decided | undefined> | undefined;
    try { deciding = dependencies.delegate(request, context, place, asking)?.catch(() => undefined); } catch { deciding = undefined; }
    if (!deciding) return {};
    const answered = deciding;
    const wait = new Promise<Decided | undefined>((resolve) => {
      let done = false;
      const finish = (value: Decided | undefined) => { if (!done) { done = true; resolve(value); } };
      void answered.then(finish);
      // An answer before the call's turn needs no turn. Otherwise it waits in its turn, so that it never shows over a
      // question, and the question that may follow comes up where it was.
      void inLine(async () => {
        if (done) return;
        // The user stopped the turn meanwhile, or Pi the call: nothing is shown, and the call is refused below without waiting.
        if (stopped() || callOver(context)) { finish(undefined); return; }
        let mine!: () => void;
        const myself = new Promise<void>((given) => { mine = given; });
        let close: (() => void) | undefined;
        try { close = dependencies.thinking?.(request, context, () => { mine(); finish(undefined); }); } catch { close = undefined; }
        try { await Promise.race([answered, myself]); } finally { try { close?.(); } catch { /* the view is gone already */ } }
      }).catch(() => undefined);
    });
    return { answered, wait };
  }

  /**
   * What Approve for me's answer leads to, once it was asked (`consulted`): an approval runs the call, a refusal is told
   * to the model, and without a screen nobody else can answer. What it leaves to the user, the question says.
   * `undefined` when the user is asked.
   */
  function afterDelegate(asking: Asking, consulted: boolean): { result: GateResult | Promise<GateResult> } | undefined {
    const { event, context, v, place, request, decided } = asking;
    const { decision } = v;
    if (consulted) {
      // The user stopped the turn while it decided: refused, as a question asked after.
      if (stopped()) {
        record(now(place), event, decision, "deny", "user", "deny-stop", decided?.judgement);
        return { result: { block: true, reason: blocked(decision, "stopped"), terminate: true } };
      }
      // Pi stopped the call while Approve for me decided: its yes is not used either.
      if (callOver(context)) {
        record(now(place), event, decision, "deny", "user", "cancel", decided?.judgement);
        return { result: { block: true, reason: blocked(decision, "cancelled") } };
      }
      // Its answer is for the call as it was judged: if the rules, the tool or where the call runs changed while it
      // thought, a question left is asked as it is now, by whoever may answer it now. Another Pi window may have saved a
      // rule meanwhile: the files are looked at first.
      if (decided) {
        try { rules.checkStale(true); } catch { /* the rules as last read */ }
        const held = pausedNow();
        if (held) return { result: held };
        const again = judge(event, context);
        if (!core!.compare(v, again, "delegate", { choice: "once", by: "delegate" })) return { result: settle(event, context, again, place) };
      }
    }
    if (decided?.verdict === "approve") {
      record(now(place), event, decision, "allow", "delegate", "once", decided.judgement);
      letThrough(event, v, asking.q.notice !== "none");
      return { result: undefined };
    }
    asking.heardBefore = decided?.verdict === "refuse" && asks.overruled(event, context.cwd);
    if (decided?.verdict === "refuse" && !asking.heardBefore) {
      // Told to the model, not the user; with a screen, the model may ask the user about this very call.
      asks.refuse(event, decided.judgement.flagged ?? []);
      record(now(place), event, decision, "deny", "delegate", "deny", decided.judgement);
      return { result: { block: true, reason: refusedByDelegate(decision, decided.judgement.flagged ?? [], event.toolCallId, context.hasUI) } };
    }
    if (!context.hasUI) {
      record(now(place), event, decision, "deny", "default", undefined, decided?.judgement);
      return { result: { block: true, reason: blocked(decision, "no-ui", undefined, overruledName(v, context)) } };
    }
    // Refused again after the user allowed it: the question says what it found, with what the user can do about it.
    if (asking.heardBefore) {
      request.careful = true;
      request.habit ??= text.delegate.allowedBefore(request.options.some((option) => option.choice === "session"));
    }
    // Where it left this to the user, the question says why, or it looks as if it had never been asked.
    warn(asking);
    return undefined;
  }

  /** What the question would offer for the session now; the model's ask about this very call offers none. */
  const offersNow = (asking: Asking) => {
    if (asking.toUser) return undefined;
    try { rules.checkStale(true); } catch { /* the rules as last read */ }
    return core!.sessionOfferNow(asking.v, boxNow(asking.event));
  };
  /** What a question offers for the session. */
  const offeredIn = ({ q }: Asking) => q.items.map((item) => item.choice).find((choice) => choice === "sandbox" || choice === "folders");

  /**
   * An answer for the session is put in place, and the call goes where it says; else why it does not run, for the model.
   * A sandbox that cannot hold the call runs nothing.
   */
  async function putInPlace(choice: SessionOffer, { event, v }: Asking): Promise<string | undefined> {
    try {
      const box = await dependencies.activate?.(choice, event);
      if (choice === "folders" || !box) return undefined;
      const inside = core!.takeInSandbox(v, box);
      if (!inside) return text.sandbox.notRun(dependencies.whyNotRun?.() ?? text.sandbox.gone);
      dependencies.record?.(event.toolCallId, inside);
      return undefined;
    } catch { return text.entry.cannotJudge; }
  }

  /**
   * The user's answer, in the question's turn, one prompt on screen at a time. It is for the call that is shown, and for no
   * other. Resolves to `undefined` when the question was out of date when its turn came.
   *
   * It returns the turn's own promise, and `ask` goes on from that one: what `ask` does with an answer before it waits for
   * anything (the rules it saves, the look, the stop, the pause of the sandbox) is then done before the next in line is
   * judged. An `async` function here, or an `await` in `ask` before those, would let the next one go first.
   */
  function answerInTurn(asking: Asking): Promise<Answer | "stopped" | "cancelled" | undefined> {
    const { event, context, v, q } = asking;
    const { decision } = v;
    // When its turn comes, an earlier answer, or anything else, may have changed what it asks. Then this request is
    // out of date: the call is judged again, which either settles it or asks about what is left.
    return inLine((): Answer | "stopped" | "cancelled" | undefined | Promise<Answer | undefined> => {
      // The user stopped the turn while this question waited: it is refused unshown, as one asked after.
      if (stopped()) return "stopped";
      // Pi stopped the call itself while its question waited: nobody is asked, as a dialog of Pi's gives no answer then.
      if (callOver(context)) return "cancelled";
      // Another Pi window may have saved a rule while this waited.
      try { rules.checkStale(true); } catch { /* the rules as last read */ }
      // Told by the check its answer will meet: a question whose yes would not be used, or that needs none, is not shown.
      const again = judge(event, context);
      if (!core!.compare(v, again, "show", { choice: "once", by: "user" })) return undefined;
      // An answer for the session given meanwhile may settle it: the folders allowed. The
      // model's ask about this very call is the user's to answer, whatever settles it.
      if (core!.foldersNow(v, boxNow(event))) return undefined;
      // What it offers for the session changed meanwhile (a sandbox that did not start, a rule it cannot hold): asked anew.
      if (offersNow(asking) !== offeredIn(asking)) return undefined;
      const items = core!.refreshItems(asking.q, count);
      if (items !== asking.q.items) offer(asking, items);
      try { dependencies.asking?.(asked(decision.facts)); } catch { /* a listener's failure is not ours */ }
      // Its turn has come and it is shown next: the screen stays for it, whatever it reads first.
      showsNext.get(context)?.();
      asking.shown = Date.now();
      tell((witness) => witness.shown(asking));
      // The user's allows are counted in the question's own turn, before the next one in line is shown.
      return respond(asking).then(async (given) => {
        const allows = given && ALLOWS.has(given.choice);
        if (allows && q.unlisted.length && given.by === "user") { try { dependencies.assignable?.add(q.unlisted); } catch { /* a count is only an offer */ } }
        // An answer for the session is put in place in its own turn: the questions in line behind it see it. One that no
        // longer holds when it is given (another window saved a rule it cannot hold) is out of date: asked anew.
        if (given && (given.choice === "sandbox" || given.choice === "folders") && offersNow(asking) !== given.choice) return undefined;
        if (given && (given.choice === "sandbox" || given.choice === "folders") && !callOver(context)) {
          const notRun = await putInPlace(given.choice, asking);
          if (notRun) return { ...given, notRun };
        }
        return given;
      });
    });
  }

  /**
   * The decision is made now, when it is answered. Out of date when its turn came (no `answer`): judged again; the
   * model's ask stays the user's question. Otherwise another Pi window may have saved a rule
   * meanwhile: the files are looked at first. What the question said still holds: the answer counts as shown, over a rule
   * saved meanwhile. It does not: the answer is not used, and the call is judged as it is now, which asks again if a
   * question is left. A no holds whatever changed, and needs no second judgement. `undefined` when the answer is used.
   */
  function judgedAgain(asking: Asking, answer: Answer | undefined, application?: ToUser): { result: End | Promise<End> } | undefined {
    const { event, context, place } = asking;
    function reconsider(again: Verdict, changed: boolean): End | Promise<End> {
      if (!application) {
        const result = settle(event, context, changed ? again.forOccasion("changed") : again, place);
        return result instanceof Promise ? result.then(ordinary) : ordinary(result);
      }
      const paused = pausedNow();
      if (paused) return ordinary(paused);
      if (again.rule.kind === "allow") return { kind: "settled" };
      if (again.rule.kind === "deny") return { kind: "blocked", block: { block: true, reason: blocked(again.decision, again.rule.how, undefined, overruledName(again, context)) } };
      const own = again.rule.kind === "confirm";
      const occasion = !own ? (changed ? "model-changed" : "model") : (changed ? "changed" : "call");
      return ask(event, context, again.forOccasion(occasion), place, application, own);
    }
    if (!answer) return { result: reconsider(judge(event, context), false) };
    if (!NO.has(answer.choice)) {
      try { rules.checkStale(true); } catch { /* the rules as last read */ }
      const held = pausedNow();
      if (held) return { result: ordinary(held) };
      const again = judge(event, context);
      // Answered to run in the sandbox: that is where the question now says it runs.
      if (!core!.compare(asking.v, again, "answer", answer, answer.choice === "sandbox")) return { result: reconsider(again, true) };
    }
    return undefined;
  }

  /** Saved while the call goes on; that a save failed is said once, the first time. */
  function save(context: GateContext, change: Parameters<typeof rules.apply>[0]): void {
    void rules.apply(change).then((result) => {
      for (const one of result.saved ? [change].flat() : []) if (one.kind === "add" && one.scope !== "session" && one.rule.type === "tool") dependencies.onToolDecided?.(one.rule.tool);
      if (result.saved || saveFailureTold) return;
      saveFailureTold = true;
      dependencies.onSaveFailed?.(context, result.error);
    });
  }

  /** What an answer stores: the names chosen for the list, the look it asked for, and its rules, saved while the call goes on. */
  function saveAnswer(asking: Asking, answer: Answer): boolean {
    const { context, v, q } = asking;
    const allowed = ALLOWS.has(answer.choice);
    const chosen = q.items.find((item) => item.choice === answer.choice);
    // The names chosen go on the user's list.
    if (chosen?.choice === "assignable") save(context, { kind: "assignable", add: [...chosen.names] });
    // The look's one question comes next, in the line of the questions, so that two dialogs never show at once.
    if (answer.choice === "look" && dependencies.onLook) { const tool = v.decision.facts.tool; next(() => dependencies.onLook!(context, tool)); }
    const created = allowed && chosen && "save" in chosen ? chosen.save : [];
    // It takes the place of a rule for the same thing saved while the question was open: said once.
    const known = new Set(v.entries.map((entry) => JSON.stringify([entry.scope, ruleKey(entry.rule), effectOf(entry.rule)])));
    const replaces = created.some(({ scope, rule }) => rules.current().entries.some((entry) => entry.scope === scope && ruleKey(entry.rule) === ruleKey(rule)
      && effectOf(entry.rule) !== effectOf(rule) && !known.has(JSON.stringify([entry.scope, ruleKey(entry.rule), effectOf(entry.rule)]))));
    if (replaces) { try { dependencies.onReplaced?.(context); } catch { /* a listener's failure is not ours */ } }
    if (created.length) tell((witness) => witness.saved(asking.event, created));
    for (const rule of created) save(context, { kind: "add", ...rule });
    return allowed;
  }

  /** The answer's line in the log, then who is told, and what Pi gets: the call goes on, or is blocked with why. */
  function conclude(asking: Asking, answer: Answer, allowed: boolean, model: boolean): End {
    const { event, context, place, decided, late } = asking;
    const { decision } = asking.v;
    // Its answer was no answer, or the user did not wait for it (6b): written next to the user's.
    const judging = decided ? Promise.resolve(decided.judgement) : late;
    const settled = answer;
    const at = now(place);
    const waited = asking.shown === undefined ? undefined : Date.now() - asking.shown;
    records.answered(at, event, decision, allowed ? "allow" : "deny", settled.by, settled.by === "error" ? undefined : settled.choice, waited, judging, decided?.judgement);
    // The user allowed a search whose files could not be listed: it may go on as written (`unseenAllowed`).
    if (!model && allowed && asking.q.unseen) unseen.add(event.toolCallId);
    if (allowed) {
      if (settled.by !== "user") return { kind: "settled" };
      const yes: UserYes = { kind: "yes", verdict: asking.v, note: answer.note };
      if (model) asks.allowed(event, context.cwd, yes);
      else letThrough(event, asking.v, asking.q.notice !== "none");
      return yes;
    }
    // Nobody said no when the question could not be shown, or Pi stopped the call while it was asked about.
    const refused = settled.by === "user";
    if (refused) { try { dependencies.onDenied?.(event, asking.q.pauseOnNo); } catch { /* a listener's failure is not ours */ } }
    // A no takes back every earlier yes for this call that is not used, whoever asked: what Approve for me says goes to the model again.
    if (refused) asks.denied(event, context.cwd);
    if (answer.choice === "deny-stop" && settled.by === "user") {
      stoppedAt = dependencies.message();
      // A batch of calls in Pi goes on unless every one says stop: the turn is stopped by Pi itself.
      try { context.abort?.(); } catch { /* the turn is still refused call by call */ }
      return { kind: "no", block: { block: true, reason: blocked(decision, "stopped"), terminate: true } };
    }
    return { kind: refused ? "no" : "blocked", block: { block: true, reason: blocked(decision, settled.by === "error" ? "unshown" : answer.choice === "cancel" ? "cancelled" : "denied", answer.note) } };
  }

  /**
   * `toUser`: the model asked the user about a call Approve for me did not allow, in `said`, with what it `found`. The call
   * does not run now. `own`: it is dangerous by now, and is shown as the call's own confirmation, without the model's words.
   */
  async function ask(event: GateEvent, context: GateContext, v: Verdict, place: Place, toUser?: ToUser, own = false): Promise<End> {
    const model = toUser !== undefined;
    const { decision } = v;
    if (stopped()) {
      record(now(place), event, decision, "deny", "user", "deny-stop");
      return { kind: "blocked", block: { block: true, reason: blocked(decision, "stopped"), terminate: true } };
    }
    const asking = question(dependencies, event, context, v, place, own ? undefined : toUser);
    if (own) asking.request.noteHelp = text.prompt.noteFirst;
    const consulted = consult(asking);
    if (consulted?.wait) {
      asking.decided = await consulted.wait;
      if (!asking.decided) asking.late = consulted.answered!.then((given) => given?.judgement);
    }
    const delegated = afterDelegate(asking, consulted !== undefined);
    if (delegated) return ordinary(await delegated.result);
    let given: Awaited<ReturnType<typeof answerInTurn>>;
    try { given = await answerInTurn(asking); }
    catch (error) {
      if (!model || !(error instanceof TypingUnknown)) throw error;
      given = { choice: "cancel", by: "error" };
    }
    // Pi stopped the call while it was asked about: a yes that still came is not used. Nothing is saved, nothing runs.
    if (given === "stopped" || given === "cancelled" || (given && callOver(context) && (given.choice === "cancel" ? given.by === "user" : !NO.has(given.choice)))) {
      const stop = given === "stopped";
      records.answered(now(place), event, decision, "deny", "user", stop ? "deny-stop" : "cancel", asking.shown === undefined ? undefined : Date.now() - asking.shown, asking.decided ? Promise.resolve(asking.decided.judgement) : asking.late, asking.decided?.judgement);
      return { kind: "blocked", block: { block: true, reason: blocked(decision, stop ? "stopped" : "cancelled"), ...(stop ? { terminate: true } : {}) } };
    }
    const answer = given;
    // An answer for the session that could not be put in place: the call does not run, whatever is judged now.
    if (answer?.notRun) {
      records.answered(now(place), event, decision, "deny", "user", answer.choice, asking.shown === undefined ? undefined : Date.now() - asking.shown, asking.decided ? Promise.resolve(asking.decided.judgement) : asking.late, asking.decided?.judgement);
      return ordinary({ block: true, reason: answer.notRun });
    }
    const again = judgedAgain(asking, answer, toUser);
    if (again) return again.result;
    const allowed = saveAnswer(asking, answer!);
    // A call the model asked about does not run now: its note goes with the answer to that.
    if (allowed && answer!.note && !model) {
      try { dependencies.onNote?.(event, asking.request.summary, answer!.note); } catch { /* a listener's failure is not ours */ }
    }
    return conclude(asking, answer!, allowed, model);
  }

  /** A decided call: allow, or deny with a reason the model can act on. */
  function settle(event: GateEvent, context: GateContext, v: Verdict, place: Place): GateResult | Promise<GateResult> {
    const held = pausedNow();
    if (held) { tell((witness) => witness.paused(event)); return held; }
    const { decision, rule } = v;
    // The user allowed this very call when the model asked: it runs once, as answered. What is refused stays so,
    // and a call the rules now allow uses the allowance up, so that it is not left for later.
    const allowed = asks.pass(event, context.cwd, (old) => core!.compare(old, v, "replay", { choice: "once", by: "user" }));
    const yes = allowed && (allowed.rule.kind === "ask" || allowed.rule.kind === "confirm") ? allowed.rule.question() : undefined;
    if (yes && rule.kind === "ask") {
      record(now(place), event, decision, "allow", "user", "approved");
      letThrough(event, v, yes.notice !== "none");
      return undefined;
    }
    if (rule.kind === "allow") {
      record(now(place), event, decision, "allow", rule.by);
      // What a question said about where the call runs holds to the end, whatever was judged since.
      letThrough(event, v, yes && yes.notice !== "none");
      return undefined;
    }
    if (rule.kind === "deny") {
      record(now(place), event, decision, "deny", rule.by);
      // Only Strict refuses what it would otherwise ask about; any other refusal is the rules' own (You Shall Pass refuses a search it cannot list).
      return { block: true, reason: blocked(decision, rule.how, undefined, overruledName(v, context)) };
    }
    const { resolution } = rule;
    if (resolution.kind === "sandbox") {
      dependencies.record?.(event.toolCallId, resolution.binding);
      record(now(place), event, { ...decision, kind: "allow", reason: "sandbox", detail: `sandbox: ${decision.reason}` }, "allow", "sandbox");
      return undefined;
    }
    if (resolution.kind === "folders") {
      record(now(place), event, { ...decision, kind: "allow", reason: "session-folders", detail: `session: ${decision.reason}` }, "allow", "rule");
      return undefined;
    }
    // Without a screen only Approve for me can answer, when the user let it (6b); ask() refuses what it leaves.
    if (!context.hasUI && !dependencies.delegate) {
      record(now(place), event, decision, "deny", "default");
      return { block: true, reason: blocked(decision, "no-ui", undefined, overruledName(v, context)) };
    }
    return shown(event, context, v, place).then(forPi);
  }

  /** A question on its own screen (`screen`), from the wait for Approve for me to the answer. */
  function shown(event: GateEvent, context: GateContext, v: Verdict, place: Place, toUser?: ToUser): Promise<End> {
    const screen = dependencies.screen?.(context);
    if (!screen) return ask(event, context, v, place, toUser);
    if (screen.coming) showsNext.set(screen.context, screen.coming);
    return ask(event, screen.context, v, place, toUser).finally(screen.end);
  }

  /** Judges a call where it is made. Synchronous when the judgement is; an allowed call then waits for its result. */
  function check(event: GateEvent, context: GateContext, place: Place): GateResult | Promise<GateResult> {
    if (!core) return preloadEvaluate().then(() => check(event, context, place), (error: unknown) => failed(event, place, error));
    const allowed = (result: GateResult) => {
      if (!result) records.ran(event, place);
      return result;
    };
    const result = judged(event, context, place);
    // A question that fails ends in a block, never in a rejection that Pi would show as it is.
    return result instanceof Promise ? result.then(allowed, (error: unknown) => failed(event, place, error)) : allowed(result);
  }

  function failed(event: GateEvent, place: Place, error: unknown): GateResult {
    try { failure(event, place, failureDecision(callOf(event), error)); } catch { /* the log failed too */ }
    return { block: true, reason: text.entry.cannotJudge };
  }

  /** The place exists only once the session's files are read, so nothing is judged before. */
  function judged(event: GateEvent, context: GateContext, place: Place): GateResult | Promise<GateResult> {
    try {
      // Another process saved a rule: it is read now, so it applies to this very call.
      rules.checkStale();
      return settle(event, context, judge(event, context), place);
    } catch (error) {
      // Never throw at Pi: an error of ours becomes a question, or a refusal where nobody can be asked.
      try {
        const decision = failureDecision(callOf(event), error);
        failure(event, place, decision);
        return settle(event, context, core!.failureVerdict(callOf(event), decision, rules.current(), boxNow(event), look, count), place);
      } catch {
        return { block: true, reason: text.entry.cannotJudge };
      }
    }
  }

  return {
    /** Resolves when no log entry waits for the delegate's judgement any more. */
    idle: records.idle,
    /** Pi is closing: what still waits for the delegate is written now, without its judgement. */
    writeWaiting: records.writeWaiting,
    /** Another question (a site the sandbox is asked about) waits its turn with these, so that two dialogs never show at once. `undefined` when the user stopped the turn. */
    inTurn<T>(ask: () => Promise<T>): Promise<T | undefined> {
      return inLine(() => (stopped() ? undefined : ask()));
    },
    /** Synchronous unless another process's rules are being read or a question is needed. */
    check,
    /**
     * Whether the user allowed this call when asked because what its search reads could not be listed. Once per call:
     * every other search that cannot be listed when it goes on is blocked.
     */
    unseenAllowed(id: string): boolean { return unseen.delete(id); },
    /**
     * Pi's result of a call: its line in the log, for a call this allowed. `run`: what the sandbox's bash knows of
     * it, which knows better when it started. Only queues.
     */
    finished: records.finished,
    /** Pi's run is over: a call allowed in it and not told of again never ran. */
    runEnded: records.runEnded,
    /**
     * The model asks the user about a call Approve for me did not allow: the user's question, as any other, with
     * the model's reason and what Approve for me found. Allowed, the very same call made again runs once. Resolves to
     * what the model is told.
     */
    async approve(call: string, said: string, context: GateContext, place: Place): Promise<string> {
      if (!core) await preloadEvaluate();
      const held = asks.take(call, context.hasUI);
      if (held === "unknown") return toModel.approval.unknown;
      if (held === "no-screen") return toModel.approval.noScreen;
      // Another Pi window may have saved a rule since the call was refused.
      try { rules.checkStale(true); } catch { /* the rules as last read */ }
      const paused = pausedNow();
      if (paused) return paused.reason;
      const v = judge(held.event, context, "model");
      if (v.rule.kind === "allow") return toModel.approval.settled;
      if (v.rule.kind === "deny") return toModel.approval.blocked(blocked(v.decision, "rule", undefined, overruledName(v, context)));
      const plain = said.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
      const end = await shown(held.event, context, v, place, { said: plain.length > APPROVAL_REASON ? `${plain.slice(0, APPROVAL_REASON - 1)}…` : plain, found: held.found });
      switch (end.kind) {
        case "yes": return toModel.approval.allowed(end.note);
        case "settled": return toModel.approval.settled;
        case "no": case "blocked": return end.block.reason;
      }
    },
    /** What the sandbox closes for a command as it starts, by the rules of now: what it is only guessed to change of what is protected. */
    async closedGuesses(command: string, cwd: string): Promise<readonly string[]> {
      if (!core) await preloadEvaluate();
      return core!.closedGuesses(command, cwd, rules.current().rules, dependencies.environment(cwd));
    },
    /** A new session: calls blocked or allowed in another are not this one's. */
    forgetApprovals(): void { asks.forget(); records.runEnded(); },
  };
}

export type Gate = ReturnType<typeof createGate>;
