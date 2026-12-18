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
import type { evaluate as EvaluateFn } from "../../src/permissions/evaluate/index.ts";
import type { Decision, Environment, Rules, Suggestion } from "../../src/permissions/evaluate/types.ts";
import { mergeToolRules, toolRuleApplies, type RuleInput, type RulesStore, type Scope, type StoredToolRule } from "../../src/permissions/rules/store.ts";
import { offeredFor, ruleKey } from "../../src/permissions/rules/model.ts";
import { namesScript } from "../../src/permissions/evaluate/script-names.ts";

let evaluateFn: typeof EvaluateFn | undefined;
let loadingEvaluate: Promise<void> | undefined;
/** Preloads the decision core in the background (at session start) so tool calls stay synchronous. */
export function preloadEvaluate(): Promise<void> {
  return (loadingEvaluate ??= import("../../src/permissions/evaluate/index.ts").then((mod) => { evaluateFn = mod.evaluate; }));
}
import { blocked, refusedByDelegate, toModel } from "./model-copy.ts";
import type { Decided } from "./delegate.ts";
import { TypingUnknown } from "../shared/typing.ts";
import { ruleFor, text, type Choice, type SessionOffer } from "./copy.ts";
import { effectOf, keeps, NO, rulesFor, valid } from "./answers.ts";
import { asked, byOf, createGateLog, wholeSummary, type Asked } from "./gate-log.ts";
import { createModelAsks } from "./model-asks.ts";
import { overruledRule, question, type Answer, type AskRequest, type Asking, type Judged, type ToUser } from "./question.ts";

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
   * does not take the question. An approval runs the call; a no is told to the model; no answer asks the user.
   */
  delegate?: (request: AskRequest, context: GateContext, place: Place) => Promise<Decided> | undefined;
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
  /** The sandbox trial: whether it takes this question over, so the call runs in the sandbox unasked (scope table 12). Must answer at once. */
  sandbox?: (decision: Decision, event: GateEvent) => boolean;
  /** What a question may offer for the rest of the session in place of a rule. Must answer at once. */
  sessionOffer?: (decision: Decision, event: GateEvent) => SessionOffer | undefined;
  /**
   * The user chose it: `undefined` when the call goes on (with `sandbox`, in the sandbox this turned on), else why it
   * does not run, for the model.
   */
  forSession?: (choice: SessionOffer, decision: Decision, event: GateEvent) => Promise<string | undefined>;
  /** Whether the user allowed this call for the session by answering `folders`. Must answer at once. */
  sessionAllows?: (decision: Decision, event: GateEvent) => boolean;
  /** Whether this call, once allowed, runs outside the sandbox: the question says so. Must answer at once. */
  outside?: (event: GateEvent, decision: Decision) => boolean;
  /** Commands run with the secrets closed, without the sandbox mode. */
  closesSecrets?: () => boolean;
  /** Whether this call, once allowed and not said to run outside, runs in the sandbox. Must answer at once. */
  inside?: (event: GateEvent) => boolean;
  /** Told when a call is allowed by a rule, the user or Approve for me, not by the sandbox. */
  /** `shownOutside`: after a question, whether it said the call runs outside the sandbox; what it did not say does not happen. */
  /** Every message that reached the model, the user's or not: a one-time yes ends with the next one. */
  delivered: () => number;
  onAllowed?: (event: GateEvent, decision: Decision, told: boolean | undefined) => void;
  /** The user's note for the model with a yes to this one call: `call` names it, shortened as the log has it. */
  onNote?: (event: GateEvent, call: string, note: string) => void;
  /** Told when the user said no to a question, in any of its ways, with the call. */
  onDenied?: (event: GateEvent) => void;
  /** How often the user allowed what this suggestion covers one call at a time, as the log shows. Must answer at once. */
  habit?: (suggestion: Suggestion, project: string) => number;
  /** Allows of calls asked about only because of variables outside the whitelist, by name (scope table 2.1). */
  assignable?: { count(name: string): number; add(names: readonly string[]): void };
}

/** The answers that let the call run. */
const ALLOWS: ReadonlySet<Answer["choice"]> = new Set<Choice>(["once", "session", "always", "scripts", "look", "assignable", "sandbox", "folders"]);

/** The most of the model's reason a question about a refused call shows: two short sentences. */
const APPROVAL_REASON = 300;

export function createGate(dependencies: GateDependencies) {
  const { rules, catalog } = dependencies;
  const records = createGateLog(dependencies);
  const { now, record, failure } = records;
  /** Questions wait their turn; one prompt is on screen at a time. */
  let queue: Promise<unknown> = Promise.resolve();
  /** For a question's screen: what tells it that the question is shown next, once its turn has come (`screen.ts`). */
  const showsNext = new WeakMap<GateContext, () => void>();
  /** Questions that would create the same rule are asked once. */
  const inflight = new Map<string, Promise<Answer | undefined>>();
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
  function overruledName(judged: Judged, context: GateContext): string | undefined {
    const rule = overruledRule(judged.decision, judged.entries);
    return rule && ruleFor(rule, dependencies.environment(context.cwd).home);
  }

  function judge(event: GateEvent, context: GateContext): Judged {
    const snapshot = rules.current();
    const identity = catalog.identify(event.toolName);
    let forCall: Rules = snapshot.rules;
    let outdated: StoredToolRule | undefined;
    if (identity) {
      // A rule belongs to the tool it was given for: another source does not inherit it, and an
      // allow is asked once more when the parameters changed. Only that one rule is
      // set aside; other rules for the same tool, in other scopes, keep counting.
      const valid = snapshot.tools.filter((rule) => {
        if (rule.tool !== event.toolName) return true;
        if (toolRuleApplies(rule, identity)) return true;
        if (rule.decision === "allow" && !(rule.source && rule.source !== identity.source)) outdated = rule;
        return false;
      });
      if (valid.length !== snapshot.tools.length) forCall = { ...snapshot.rules, tools: mergeToolRules(valid) };
    }
    const info = identity ? { parameters: identity.parameters, builtin: identity.builtin, ...(identity.fileShape ? { fileShape: true } : {}) } : undefined;
    const decision = evaluateFn!({ tool: event.toolName, input: event.input }, forCall, dependencies.environment(context.cwd), info);
    // The change is worth a word only when it is the reason for asking.
    const schemaChanged = outdated !== undefined && decision.reason === "no-tool-rule";
    // What the question offers is bound here, once, to the tool it was judged for.
    const offered = decision.suggestion && { suggestion: offeredFor(decision.suggestion, identity), ...(decision.more ? { more: decision.more.map((item) => offeredFor(item, identity)) } : {}) };
    return { decision: offered ? { ...decision, ...offered } : decision, version: snapshot.version, identity, schemaChanged, allowedWith: schemaChanged ? outdated?.params : undefined, entries: snapshot.entries, level: forCall.level };
  }

  async function respond(request: AskRequest, context: GateContext): Promise<Answer> {
    let failed = false;
    for (const responder of dependencies.responders) {
      try {
        const answer = await responder(request, context);
        if (answer && valid(request, answer)) return answer;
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
    if (asking.toUser || asking.judged.askedAgain || !request.delegable || !dependencies.delegate) return undefined;
    let deciding: Promise<Decided | undefined> | undefined;
    try { deciding = dependencies.delegate(request, context, place)?.catch(() => undefined); } catch { deciding = undefined; }
    if (!deciding) return {};
    const answered = deciding;
    const wait = new Promise<Decided | undefined>((resolve) => {
      let done = false;
      const finish = (value: Decided | undefined) => { if (!done) { done = true; resolve(value); } };
      void answered.then(finish);
      // An answer before the call's turn needs no turn. Otherwise it waits in its turn, so that it never shows over a
      // question, and the question that may follow comes up where it was.
      const turn = queue.then(async () => {
        if (done) return;
        // The user stopped the turn meanwhile, or Pi the call: nothing is shown, and the call is refused below without waiting.
        if (stopped() || callOver(context)) { finish(undefined); return; }
        let mine!: () => void;
        const myself = new Promise<void>((given) => { mine = given; });
        let close: (() => void) | undefined;
        try { close = dependencies.thinking?.(request, context, () => { mine(); finish(undefined); }); } catch { close = undefined; }
        try { await Promise.race([answered, myself]); } finally { try { close?.(); } catch { /* the view is gone already */ } }
      });
      queue = turn.catch(() => undefined);
    });
    return { answered, wait };
  }

  /**
   * What Approve for me's answer leads to, once it was asked (`consulted`): an approval runs the call, a refusal is told
   * to the model, and without a screen nobody else can answer. What it leaves to the user, the question says.
   * `undefined` when the user is asked.
   */
  function afterDelegate(asking: Asking, consulted: boolean): { result: GateResult | Promise<GateResult> } | undefined {
    const { event, context, judged, place, request, decided } = asking;
    const { decision } = judged;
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
      // Its answer is for the call as it was judged: if the rules or the tool changed while it thought, the call is judged
      // again, and a question left is asked as it is now, by whoever may answer it now. Another
      // Pi window may have saved a rule meanwhile: the files are looked at first.
      if (decided) {
        try { rules.checkStale(true); } catch { /* the rules as last read */ }
        const held = pausedNow();
        if (held) return { result: held };
      }
      if (decided && (rules.current().version !== judged.version || catalog.identify(event.toolName)?.schema !== judged.identity?.schema)) {
        return { result: settle(event, context, judge(event, context), place) };
      }
    }
    if (decided?.verdict === "approve") {
      record(now(place), event, decision, "allow", "delegate", "once", decided.judgement);
      try { dependencies.onAllowed?.(event, decision, asking.runsOutside); } catch { /* a listener's failure is not ours */ }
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
      return { result: { block: true, reason: blocked(decision, "no-ui", undefined, overruledName(judged, context)) } };
    }
    // Refused again after the user allowed it: the question says what it found, with what the user can do about it.
    if (asking.heardBefore) {
      request.careful = true;
      request.warning = [request.warning, text.delegate.found(decided?.judgement.flagged ?? [])].filter(Boolean).join("\n");
      request.habit ??= text.delegate.allowedBefore(request.options.some((option) => option.choice === "session"));
    }
    // It left this to the user: the question says why, or it looks as if it had never been asked.
    if (decided?.verdict === "human") request.warning = [request.warning, text.delegate.noAnswer(decided.judgement.concerns?.[0])].filter(Boolean).join("\n");
    return undefined;
  }

  /** What the question would offer for the session now; the model's ask about this very call offers none. */
  const offersNow = (asking: Asking) => {
    if (asking.toUser) return undefined;
    try { rules.checkStale(true); } catch { /* the rules as last read */ }
    return dependencies.sessionOffer?.(asking.judged.decision, asking.event);
  };

  /**
   * The user's answer, in the question's turn, one prompt on screen at a time. One answer serves calls that would store
   * the same rule (`shared`). Resolves to `undefined` when the question was out of date when its turn came.
   */
  function answerInTurn(asking: Asking): { answer: Promise<Answer | undefined>; shared: boolean } {
    const { event, context, judged, request, suggestion, more, category, unlisted } = asking;
    const { decision } = judged;
    // One answer serves calls that would store the same rule, and run on the same side of the sandbox: a question
    // that did not say "outside" does not let a call run outside.
    // The model's ask about a refused call is a question of its own.
    // Runs of one script differ by their arguments, which the rule leaves out: each is a question of its own (hard gate 4).
    const oneRun = [suggestion, ...(more ?? [])].some((item) => item?.kind === "command" && namesScript(item.prefix)) ? [wholeSummary(event, decision.facts)] : [];
    // Nor does an answer for the session serve a call it was not offered for.
    const forSession = request.options.find((option) => option.choice === "sandbox" || option.choice === "folders")?.choice ?? "";
    const key = suggestion && !asking.toUser && category !== "dangerous" && category !== "config" ? `${category}:${asking.runsOutside ? "outside:" : ""}${forSession}:${JSON.stringify([suggestion, ...(more ?? []), ...oneRun])}` : undefined;
    const shared = key ? inflight.get(key) : undefined;
    if (shared) return { answer: shared, shared: true };
    // When its turn comes, an earlier answer may have changed the rules. Then this request is
    // out of date: the call is judged again, which either settles it or asks about what is left.
    const turn = queue.then((): Answer | undefined | Promise<Answer | undefined> => {
      // The user stopped the turn while this question waited: it is refused unshown, as one asked after.
      if (stopped()) return { choice: "deny-stop", by: "user" };
      // Pi stopped the call itself while its question waited: nobody is asked, as a dialog of Pi's gives no answer then.
      if (callOver(context)) return { choice: "cancel", by: "user" };
      // Another Pi window may have saved a rule while this waited.
      try { rules.checkStale(true); } catch { /* the rules as last read */ }
      if (rules.current().version !== judged.version) return undefined;
      // An answer for the session given meanwhile may settle it: the sandbox turned on, or the folders allowed. The
      // model's ask about this very call is the user's to answer, whatever settles it.
      if (!asking.toUser && (dependencies.sessionAllows?.(decision, event) || (!asking.sandboxed.outside && !asking.sandboxed.contained && dependencies.inside?.(event) === true))) return undefined;
      // What it offers for the session changed meanwhile (a sandbox that did not start, a rule it cannot hold): asked anew.
      if (offersNow(asking) !== asking.session) return undefined;
      if (unlisted.length && asking.counted().length !== asking.listable.length) {
        asking.listable = asking.counted();
        request.options = asking.optionsFor(asking.listable);
      }
      try { dependencies.asking?.(asked(decision.facts)); } catch { /* a listener's failure is not ours */ }
      // Its turn has come and it is shown next: the screen stays for it, whatever it reads first.
      showsNext.get(context)?.();
      asking.shown = Date.now();
      // The user's allows are counted in the question's own turn, before the next one in line is shown.
      return respond(request, context).then(async (given) => {
        const allows = given && ALLOWS.has(given.choice);
        if (allows && unlisted.length && given.by === "user") { try { dependencies.assignable?.add(unlisted); } catch { /* a count is only an offer */ } }
        // An answer for the session is put in place in its own turn: the questions in line behind it see it. One that no
        // longer holds when it is given (another window saved a rule it cannot hold) is out of date: asked anew.
        if (given && (given.choice === "sandbox" || given.choice === "folders") && offersNow(asking) !== given.choice) return undefined;
        if (given && (given.choice === "sandbox" || given.choice === "folders") && !callOver(context)) {
          const notRun = await (dependencies.forSession?.(given.choice, decision, event) ?? Promise.resolve(undefined)).catch(() => text.entry.cannotJudge);
          if (notRun) return { ...given, notRun };
        }
        return given;
      });
    });
    queue = turn.catch(() => undefined);
    if (key) { inflight.set(key, turn); void turn.finally(() => inflight.delete(key)).catch(() => undefined); }
    return { answer: turn, shared: false };
  }

  /**
   * The decision is made now, when it is answered. Out of date when its turn came (no `answer`): judged again; the
   * model's ask stays the user's question. Otherwise another Pi window may have saved a rule
   * meanwhile: the files are looked at first. What the question said still holds: the answer counts as shown, over a rule
   * saved meanwhile. It does not: the answer is not used, and the call is judged as it is now, which asks again if a
   * question is left. A no holds whatever changed, and needs no second judgement. `undefined` when the answer is used.
   */
  function judgedAgain(asking: Asking, answer: Answer | undefined): { result: GateResult | Promise<GateResult> } | undefined {
    const { event, context, judged, place, toUser } = asking;
    if (!answer) {
      const again = judge(event, context);
      return { result: toUser && again.decision.kind === "ask" ? ask(event, context, again, place, toUser) : settle(event, context, again, place) };
    }
    if (!NO.has(answer.choice)) {
      try { rules.checkStale(true); } catch { /* the rules as last read */ }
      const held = pausedNow();
      if (held) return { result: held };
      const again = judge(event, context);
      if (!keeps(answer, asking.request, judged, again, asking.sandboxed, event, (asked) => dependencies.inside?.(asked))) {
        const anew: Judged = { ...again, askedAgain: true };
        return { result: toUser && anew.decision.kind === "ask" ? ask(event, context, anew, place, toUser) : settle(event, context, anew, place) };
      }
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
  function saveAnswer(asking: Asking, answer: Answer, shared: boolean): { allowed: boolean; created: { scope: Scope; rule: RuleInput }[] } {
    const { context, judged, request } = asking;
    const allowed = ALLOWS.has(answer.choice);
    // The names chosen go on the user's list (2.1).
    if (answer.choice === "assignable" && !shared) save(context, { kind: "assignable", add: asking.listable });
    // The look's one question waits its turn with the questions, so that two dialogs never show at once.
    // Only the call that asked starts the look: calls sharing its answer do not start another.
    if (answer.choice === "look" && !shared && dependencies.onLook) { const tool = judged.decision.facts.tool; queue = queue.then(() => dependencies.onLook!(context, tool)).catch(() => undefined); }
    const created = allowed && !shared ? rulesFor(request, answer.choice as Choice) : [];
    // It takes the place of a rule for the same thing saved while the question was open: said once.
    const known = new Set(judged.entries.map((entry) => JSON.stringify([entry.scope, ruleKey(entry.rule), effectOf(entry.rule)])));
    const replaces = created.some(({ scope, rule }) => rules.current().entries.some((entry) => entry.scope === scope && ruleKey(entry.rule) === ruleKey(rule)
      && effectOf(entry.rule) !== effectOf(rule) && !known.has(JSON.stringify([entry.scope, ruleKey(entry.rule), effectOf(entry.rule)]))));
    if (replaces) { try { dependencies.onReplaced?.(context); } catch { /* a listener's failure is not ours */ } }
    for (const rule of created) save(context, { kind: "add", ...rule });
    return { allowed, created };
  }

  /** The answer's line in the log, then who is told, and what Pi gets: the call goes on, or is blocked with why. */
  function conclude(asking: Asking, answer: Answer, allowed: boolean, created: readonly { scope: Scope }[]): GateResult {
    const { event, context, place, decided, late } = asking;
    const { decision } = asking.judged;
    // The question asked once for several calls is judged once, with the first.
    // Its answer was no answer, or the user did not wait for it (6b): written next to the user's.
    const judging = decided ? Promise.resolve(decided.judgement) : late;
    const settled = answer;
    const at = now(place);
    const waited = asking.shown === undefined ? undefined : Date.now() - asking.shown;
    records.answered(at, event, decision, allowed ? "allow" : "deny", settled.by, settled.by === "error" ? undefined : settled.choice, waited, judging);
    // The user allowed a search whose files could not be listed: it may go on as written (`unseenAllowed`).
    if (allowed && decision.reason === "unseen-search") unseen.add(event.toolCallId);
    if (allowed) {
      if (settled.by === "user") { try { dependencies.onAllowed?.(event, decision, asking.runsOutside); } catch { /* a listener's failure is not ours */ } }
      return undefined;
    }
    // Nobody said no when the question could not be shown, or Pi stopped the call while it was asked about.
    const refused = settled.by === "user" && !(answer.choice === "cancel" && callOver(context));
    if (refused) { try { dependencies.onDenied?.(event); } catch { /* a listener's failure is not ours */ } }
    // The user took the yes back: what Approve for me says goes to the model again.
    if (refused && asking.heardBefore) asks.takeBack(event, context.cwd);
    if (answer.choice === "deny-stop" && settled.by === "user") {
      stoppedAt = dependencies.message();
      // A batch of calls in Pi goes on unless every one says stop: the turn is stopped by Pi itself.
      try { context.abort?.(); } catch { /* the turn is still refused call by call */ }
      return { block: true, reason: blocked(decision, "stopped"), terminate: true };
    }
    return { block: true, reason: blocked(decision, settled.by === "error" ? "unshown" : answer.choice === "cancel" ? "cancelled" : "denied", answer.note) };
  }

  /** `toUser`: the model asked the user about a call Approve for me did not allow, in `said`, with what it `found`. */
  async function ask(event: GateEvent, context: GateContext, judged: Judged, place: Place, toUser?: ToUser): Promise<GateResult> {
    const { decision } = judged;
    if (stopped()) {
      record(now(place), event, decision, "deny", "user", "deny-stop");
      return { block: true, reason: blocked(decision, "stopped"), terminate: true };
    }
    const asking = question(dependencies, event, context, judged, place, toUser);
    const consulted = consult(asking);
    if (consulted?.wait) {
      asking.decided = await consulted.wait;
      if (!asking.decided) asking.late = consulted.answered!.then((given) => given?.judgement);
    }
    const delegated = afterDelegate(asking, consulted !== undefined);
    if (delegated) return delegated.result;
    const { answer: answering, shared } = answerInTurn(asking);
    const given = await answering;
    // Pi stopped the call while it was asked about: a yes that still came is not used. Nothing is saved, nothing runs.
    const answer: Answer | undefined = given && callOver(context) && !NO.has(given.choice) ? { choice: "cancel", by: "user" } : given;
    // An answer for the session that could not be put in place: the call does not run, whatever is judged now.
    if (answer?.notRun) {
      records.answered(now(place), event, decision, "deny", "user", answer.choice, asking.shown === undefined ? undefined : Date.now() - asking.shown, asking.decided ? Promise.resolve(asking.decided.judgement) : asking.late);
      return { block: true, reason: answer.notRun };
    }
    // Answered to run in the sandbox: that is where the question now says it runs.
    if (answer?.choice === "sandbox") asking.sandboxed = { outside: false, contained: true };
    const again = judgedAgain(asking, answer);
    if (again) return again.result;
    const { allowed, created } = saveAnswer(asking, answer!, shared);
    // What holds for the rest of the session is in place (`answerInTurn`); a call that shares the answer is put there too.
    // A sandbox that cannot hold the call runs nothing.
    if (answer!.choice === "sandbox" || answer!.choice === "folders") {
      const notRun = shared ? await (dependencies.forSession?.(answer!.choice, decision, event) ?? Promise.resolve(undefined)).catch(() => text.entry.cannotJudge) : undefined;
      if (notRun) {
        records.answered(now(place), event, decision, "deny", "user", answer!.choice, asking.shown === undefined ? undefined : Date.now() - asking.shown, asking.decided ? Promise.resolve(asking.decided.judgement) : asking.late);
        return { block: true, reason: notRun };
      }
    }
    // The note goes with the call it was typed for, not with one that shares the answer. A call the model asked about
    // does not run now: its note goes with the answer to that.
    if (allowed && answer!.note && !shared) {
      if (toUser) toUser.noted?.(answer!.note);
      else try { dependencies.onNote?.(event, asking.request.summary, answer!.note); } catch { /* a listener's failure is not ours */ }
    }
    return conclude(asking, answer!, allowed, created);
  }

  /** A decided call: allow, or deny with a reason the model can act on. */
  function settle(event: GateEvent, context: GateContext, judged: Judged, place: Place, told?: boolean): GateResult | Promise<GateResult> {
    const held = pausedNow();
    if (held) return held;
    const { decision } = judged;
    // The user allowed this very call when the model asked: it runs once, as answered. What is refused stays so,
    // and a call the rules now allow uses the allowance up, so that it is not left for later.
    const yes = asks.pass(event);
    if (yes && decision.kind === "ask") {
      record(now(place), event, decision, "allow", "user", "approved");
      try { dependencies.onAllowed?.(event, decision, yes.outside); } catch { /* a listener's failure is not ours */ }
      return undefined;
    }
    if (decision.kind === "allow") {
      record(now(place), event, decision, "allow", byOf(decision.reason));
      // What a question said about where the call runs holds to the end, whatever was judged since.
      try { dependencies.onAllowed?.(event, decision, told ?? yes?.outside); } catch { /* a listener's failure is not ours */ }
      return undefined;
    }
    if (decision.kind === "ask" && dependencies.sandbox?.(decision, event)) {
      record(now(place), event, { ...decision, kind: "allow", reason: "sandbox", detail: `sandbox: ${decision.reason}` }, "allow", "sandbox");
      return undefined;
    }
    if (decision.kind === "ask" && dependencies.sessionAllows?.(decision, event)) {
      record(now(place), event, { ...decision, kind: "allow", reason: "session-folders", detail: `session: ${decision.reason}` }, "allow", "rule");
      return undefined;
    }
    if (decision.kind === "deny") {
      const fixed = decision.reason === "secret-path" || decision.reason === "user-deny-rule";
      record(now(place), event, decision, "deny", fixed ? byOf(decision.reason) : "default");
      // Only Strict refuses what it would otherwise ask about; any other refusal is the rules' own (You Shall Pass refuses a search it cannot list).
      return { block: true, reason: blocked(decision, !fixed && judged.level === "strict" ? "strict" : "rule", undefined, overruledName(judged, context)) };
    }
    // Without a screen only Approve for me can answer, when the user let it (6b); ask() refuses what it leaves.
    if (!context.hasUI && !dependencies.delegate) {
      record(now(place), event, decision, "deny", "default");
      return { block: true, reason: blocked(decision, "no-ui", undefined, overruledName(judged, context)) };
    }
    return shown(event, context, judged, place);
  }

  /** A question on its own screen (`screen`), from the wait for Approve for me to the answer. */
  function shown(event: GateEvent, context: GateContext, judged: Judged, place: Place, toUser?: ToUser): Promise<GateResult> {
    const screen = dependencies.screen?.(context);
    if (!screen) return ask(event, context, judged, place, toUser);
    if (screen.coming) showsNext.set(screen.context, screen.coming);
    return ask(event, screen.context, judged, place, toUser).finally(screen.end);
  }

  /** Judges a call where it is made. Synchronous when the judgement is; an allowed call then waits for its result. */
  function check(event: GateEvent, context: GateContext, place: Place): GateResult | Promise<GateResult> {
    if (!evaluateFn) return preloadEvaluate().then(() => check(event, context, place), (error: unknown) => failed(event, place, error));
    const allowed = (result: GateResult) => {
      if (!result) records.ran(event, place);
      return result;
    };
    const result = judged(event, context, place);
    // A question that fails ends in a block, never in a rejection that Pi would show as it is.
    return result instanceof Promise ? result.then(allowed, (error: unknown) => failed(event, place, error)) : allowed(result);
  }

  function failed(event: GateEvent, place: Place, error: unknown): GateResult {
    try { failure(event, place, error); } catch { /* the log failed too */ }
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
        const decision = failure(event, place, error);
        return settle(event, context, { decision, version: rules.current().version, schemaChanged: false, entries: [], level: rules.current().rules.level }, place);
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
      const turn = queue.then(() => (stopped() ? undefined : ask()));
      queue = turn.catch(() => undefined);
      return turn;
    },
    /** Synchronous unless another process's rules are being read or a question is needed. */
    check,
    /**
     * Whether the user allowed this call when asked because what its search reads could not be listed. Once per call:
     * every other search that cannot be listed when it goes on is blocked (hard gate 1).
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
      if (!evaluateFn) await preloadEvaluate();
      const held = asks.take(call, context.hasUI);
      if (held === "unknown") return toModel.approval.unknown;
      if (held === "no-screen") return toModel.approval.noScreen;
      // Another Pi window may have saved a rule since the call was refused.
      try { rules.checkStale(true); } catch { /* the rules as last read */ }
      const judged = judge(held.event, context);
      if (judged.decision.kind === "allow") return toModel.approval.settled;
      if (judged.decision.kind === "deny") return toModel.approval.blocked(blocked(judged.decision, "rule", undefined, overruledName(judged, context)));
      const plain = said.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
      let outside = false;
      let note: string | undefined;
      const result = await shown(held.event, context, judged, place, { said: plain.length > APPROVAL_REASON ? `${plain.slice(0, APPROVAL_REASON - 1)}…` : plain, found: held.found, told: (said) => { outside = said; }, noted: (typed) => { note = typed; } });
      // A no takes back an earlier yes for this call, used or not: what Approve for me says goes to the model again.
      if (result?.block) { asks.denied(held.event, context.cwd); return result.reason ?? toModel.approval.refused(); }
      asks.allowed(held.event, context.cwd, outside);
      return toModel.approval.allowed(note);
    },
    /** A new session: calls blocked or allowed in another are not this one's. */
    forgetApprovals(): void { asks.forget(); records.runEnded(); },
  };
}

export type Gate = ReturnType<typeof createGate>;
