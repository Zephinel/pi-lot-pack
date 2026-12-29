/**
 * The verdict on a call, made in one place from one judgement of the rules: whether it is let through, refused or asked
 * about, who may answer and with what care, what each answer stores, and where the call runs. The gate, the question, the sandbox and Approve for me read it and do not decide any of this again.
 *
 * It loads the decision core: only the gate's preload, tests and scripts import it. Pure: it reads what `Input` and `Box`
 * give it.
 */
import type { ToolIdentity } from "./catalog.ts";
import { evaluate } from "./evaluate/index.ts";
import { judgedUse, need, onlyUser } from "./evaluate/need.ts";
import type { Decision, Environment, Facts, PathFact, Reason, Rules, ToolCall } from "./evaluate/types.ts";
import { mergeToolRules, offeredFor, ruleKey, ruleOf, toolRuleApplies, type Offered, type StoredToolRule } from "./rules/model.ts";
import type { Snapshot } from "./rules/store.ts";
import { neverOpened, readOnlyHolds, sandboxAllows, writesRemote } from "./sandbox/policy.ts";
import { categoryOf, keptIn, type AnswerValue, type Binding, type Box, type Category, type Input, type Inside, type Item, type Occasion, type Question, type Resolution, type RuleResult, type Save, type SessionOffer, type Terms, type Verdict } from "./verdict-start.ts";

// ---- What a call does, as far as where it runs depends on it.

const commandOf = ({ input }: ToolCall) => { const command = (input as { command?: unknown } | null | undefined)?.command; return typeof command === "string" ? command : ""; };
/** The model asked to run it outside the sandbox. */
const asksOutside = ({ input }: ToolCall) => (input as { outsideSandbox?: unknown } | null | undefined)?.outsideSandbox === true;

type Uses = Pick<Facts, "paths" | "held">;
const possibleWrite = (path: PathFact) => path.access === "write" || path.access === "unknown";
/** A write nobody sees in the command, nor the user allowed for this session. */
const onlyGuessed = (path: PathFact) => path.access === "unknown" && !path.agreed;
/** Where the sandbox never lets a command write: protected configuration, and the package's own list. */
const closed = (path: PathFact) => path.config !== undefined || neverOpened(path.resolved);
/**
 * A use that shows no change stays in, unless the user is asked about it as a change or for its folder: then a yes must
 * work. Nobody is asked where it is judged as run (`Facts.held`) or needs nothing of its own: in a folder open for changes,
 * a file whose changes were allowed for this session, which says nothing of what else a command does, or, while there is
 * a sandbox, one on the package's own closed list.
 */
const staysIn = (path: PathFact, facts: Uses, box: Box) => path.access === "unknown"
  && (judgedUse(path, facts.held) === "run" || (need(path, facts).what === "command" && (path.config !== undefined || (neverOpened(path.resolved) && box.live))));
/** Whether a call writes, as its command shows, where the sandbox never lets it. A folder under a closed one cannot be opened alone. */
const writesClosed = (facts: Uses, box: Box) => facts.paths.some((path) => possibleWrite(path) && (closed(path) || (!path.guessed && box.belowClosed(path.resolved))) && !staysIn(path, facts, box));
/**
 * Whether a call is one to run outside the sandbox: the model asked for it, the user listed its command, or it writes to
 * a remote or where the sandbox never lets it. Without the sandbox mode: with the closed files open.
 */
const meantOutside = (call: ToolCall, facts: Uses, box: Box) => {
  if (!box.own) return false;
  const named = asksOutside(call) || box.listed;
  return (box.live && (named || writesRemote(commandOf(call)) || writesClosed(facts, box))) || (named && box.closesSecrets);
};
/** Whether it runs there once allowed. */
const goesOutside = (call: ToolCall, facts: Uses, box: Box) => !keptIn(box) && meantOutside(call, facts, box);
/** You Shall Pass runs commands as Pi does without this extension, unless the sandbox is used in it. */
const bypasses = (box: Box) => box.level === "pass" && !(box.useInPass && box.live);

// ---- The rules.

interface Judged { readonly decision: Decision; readonly outdated?: StoredToolRule }

/** Judges a call by the rules. */
function judge({ call, snapshot, env, identity, box }: Input): Judged {
  let outdated: StoredToolRule | undefined;
  // A rule belongs to the tool it was given for: another source does not inherit it, and an
  // allow is asked once more when the parameters changed. Only that one rule is
  // set aside; other rules for the same tool, in other scopes, keep counting.
  const valid = !identity ? snapshot.tools : snapshot.tools.filter((rule) => {
    if (rule.tool !== call.tool) return true;
    if (toolRuleApplies(rule, identity)) return true;
    if (rule.decision === "allow" && !(rule.source && rule.source !== identity.source)) outdated = rule;
    return false;
  });
  const rules: Rules = valid.length === snapshot.tools.length ? snapshot.rules : { ...snapshot.rules, tools: mergeToolRules(valid) };
  const info = identity ? { parameters: identity.parameters, builtin: identity.builtin, ...(identity.fileShape ? { fileShape: true } : {}) } : undefined;
  const plain = evaluate(call, rules, env, info);
  const decision = holdsGuesses(call, plain.facts, box) ? evaluate(call, rules, { ...env, sandboxHolds: true }, info) : plain;
  // What a question offers is bound here, once, to the tool it was judged for.
  if (!decision.suggestion) return { decision, outdated };
  return { decision: { ...decision, suggestion: offeredFor(decision.suggestion, identity), ...(decision.more ? { more: decision.more.map((item) => offeredFor(item, identity)) } : {}) }, outdated };
}

/**
 * Whether the writes to protected configuration that a command is only guessed to make are stopped where it runs: it
 * stays in the sandbox, where they are closed for it when it starts. It is then judged again without them
 * (`Environment.sandboxHolds`). Not a folder on the way to such configuration (`.git`): most of it may be changed.
 */
function holdsGuesses(call: ToolCall, { paths }: Facts, box: Box): boolean {
  const guess = (path: PathFact) => onlyGuessed(path) && path.config === "named";
  return paths.some(guess) && box.own && box.live && !box.paused && box.level !== "pass" && box.level !== "strict" && box.holdsAll
    && !goesOutside(call, { paths: paths.filter((path) => !guess(path)) }, box);
}

/** What the command that starts now is only guessed to change of what is protected, by the rules of now: closed for it, whatever else is open to it. */
export const closedGuesses = (command: string, cwd: string, rules: Rules, env: Environment): readonly string[] =>
  evaluate({ tool: "bash", input: { command } }, rules, { ...env, cwd }, { builtin: true }).facts.paths.filter((path) => onlyGuessed(path) && closed(path)).map((path) => path.resolved);

// ---- What the sandbox answers.

const asksUser = (occasion: Occasion) => occasion === "model" || occasion === "model-changed";

const insideWith = (box: Box, writes: readonly string[]): Inside => ({ kind: "inside", writes, ...(box.readOnly ? { limit: box.readOnly } : {}) });

/** The sandbox takes the question over, so that the call runs in it unasked. It never runs outside it then. */
function takenOver(call: ToolCall, d: Decision, box: Box): Inside | undefined {
  if (d.kind !== "ask" || !box.own || !box.live || box.paused) return undefined;
  // To run outside, it is judged as without the sandbox. In a read-only tool set nothing does.
  const takes = box.readOnly ? readOnlyHolds(d) : sandboxAllows(d, box.level, commandOf(call), true) && !asksOutside(call) && !box.listed && !writesClosed(d.facts, box);
  // A protection the sandbox cannot hold (a pattern of the user's own): the usual questions come instead.
  return takes && box.holdsAll ? insideWith(box, []) : undefined;
}

/**
 * Whether a running sandbox would take this question over. `held`: one does run it, which keeps the network to reading
 * and stops writes to protected configuration; without, a command known to use the network is not among them.
 */
const wouldTake = (call: ToolCall, d: Decision, box: Box, held: boolean) => (held || (!d.facts.network && ![d.reason, ...(d.also ?? [])].includes("network-command")))
  && sandboxAllows(d, box.level, commandOf(call), held) && !box.listed && !writesClosed(d.facts, box) && box.holdsAll;

/** Where no sandbox runs: the user allowed such calls for this session. */
const inFolders = (call: ToolCall, d: Decision, box: Box) => d.kind === "ask" && box.folders && !box.live && box.own && !asksOutside(call) && !box.readOnly && wouldTake(call, d, box, false);

/**
 * What a question may offer for the rest of the session in place of a rule: with the switch off, to turn the sandbox on;
 * where none can run, to allow what it would take over. On macOS with the switch on, it is starting, paused or failed: its
 * own line says so.
 */
function sessionOffer(call: ToolCall, d: Decision, box: Box, occasion: Occasion): SessionOffer | undefined {
  // The model's ask about a call Approve for me refused is about this call only.
  if (asksUser(occasion) || d.once || !box.own || asksOutside(call) || box.level === "pass" || box.readOnly || (box.mac && box.enabled) || box.folders) return undefined;
  return wouldTake(call, d, box, box.mac) ? (box.mac ? "sandbox" : "folders") : undefined;
}

export const takeInSandbox = (v: Verdict, box: Box): Inside | undefined => takenOver(v.call, v.decision, box);
export const foldersNow = (v: Verdict, box: Box): boolean => !asksUser(v.occasion) && inFolders(v.call, v.decision, box);
export const sessionOfferNow = (v: Verdict, box: Box): SessionOffer | undefined => sessionOffer(v.call, v.decision, box, v.occasion);

/** Where a call that is let through runs. The first line that fits. */
function bind(call: ToolCall, facts: Facts, box: Box, told: boolean | undefined): Binding {
  if (call.tool !== "bash") return { kind: "unbound" };
  // You Shall Pass allows every call without a question, so no write and no run outside was agreed to: only the
  // model's request and the user's list of commands that run outside take a command out of the sandbox.
  if (box.level === "pass") return asksOutside(call) || box.listed ? { kind: "outside", consented: box.listed } : { kind: "unbound" };
  // Rules and lists may have changed while a question was open: a call stays where the question said it would run.
  if (told === undefined ? goesOutside(call, facts, box) : told && box.own && (box.live || box.closesSecrets)) return { kind: "outside", consented: told === true || box.listed };
  if (!box.live || !box.own) return { kind: "unbound" };
  // The writes the question was about, outside the sandbox's folders: opened for this call. What is protected,
  // refused or a secret is not among them, nor a word only guessed to be a path.
  return insideWith(box, facts.paths.filter((path) => possibleWrite(path) && !path.config && !path.guessed && (path.zone === "outside" || path.zone === "readonly")).map((path) => path.resolved));
}

// ---- The question.

/** Questions that warn of something an earlier question about the same call did not. */
const WARNED: ReadonlySet<Reason> = new Set(["dangerous-command", "protected-config", "protected-use", "secret-guess", "deny-rule-guess", "unseen-search"]);

/** Every protected file a question is about: one answer covers them all. */
const protectedFiles = (facts: Facts) => [...new Set(facts.paths.filter((path) => need(path, facts).what === "change").map((path) => path.resolved))];

/** What a question offers to remember. A rule that says "ask every time" gets no offer. */
const offersOf = (d: Decision): readonly Offered[] => (d.reason === "user-ask-rule" || !d.suggestion ? [] : [d.suggestion, ...(d.more ?? [])]);
const scriptsOf = (d: Decision) => (d.alternatives ?? []).filter((item) => item.kind === "scripts");

/** What a remembering answer would store, by rule: none when the question offers no such answer. */
function rememberKeysOf(d: Decision): readonly string[] | undefined {
  if (d.once || d.reason === "user-ask-rule") return undefined;
  if (categoryOf(d) === "config") return protectedFiles(d.facts);
  const offers = offersOf(d);
  return offers.length ? offers.map((item) => ruleKey(ruleOf(item))) : undefined;
}
const objectOf = (facts: Facts) => JSON.stringify([facts.paths.map((path) => [path.access, path.resolved]), facts.commands.map((command) => command.words)]);

/** The names outside the whitelist that may go on the list: each was allowed twice before. */
const listed = (unlisted: readonly string[], count: Input["count"]) => unlisted.filter((name) => count(name) >= 2);

/** The items every question of its kind has. The first is where the cursor starts. */
function baseItems(d: Decision, offers: readonly Offered[]): Item[] {
  const category = categoryOf(d);
  if (category === "dangerous") return [{ choice: "deny" }, { choice: "once" }];
  if (category === "config") {
    const save = protectedFiles(d.facts).map((path): Save => ({ scope: "session", rule: { type: "file", path } }));
    return [{ choice: "once" }, ...(save.length ? [{ choice: "session" as const, save }] : []), { choice: "deny" }];
  }
  // A rule for the exact line is never offered: such a line almost never comes again.
  if (offers.every((offer) => offer.kind === "command-exact")) return [{ choice: "once" }, { choice: "deny" }];
  const rules = offers.map((offer) => ruleOf(offer));
  // Commands are remembered for the project, everything else for good.
  return [{ choice: "once" }, { choice: "session", save: rules.map((rule) => ({ scope: "session", rule })) },
    { choice: "always", save: rules.map((rule) => ({ scope: rule.type === "command" ? "project" : "global", rule })) }, { choice: "deny" }];
}

/** The answers a question offers, in order, each with what it stores: the one place rules are made from an answer. */
function itemsFor(d: Decision, offers: readonly Offered[], { look, count }: Pick<Input, "look" | "count">, session: SessionOffer | undefined): Pick<Question, "items" | "variablesOffered"> {
  const base = baseItems(d, offers);
  const variablesOffered = !d.once && base.at(-1)?.choice === "deny";
  // A once-only question keeps only the answers that save nothing.
  if (d.once) return { items: base.filter((item) => item.choice === "once" || item.choice === "deny"), variablesOffered };
  if (!variablesOffered) return { items: base, variablesOffered };
  // What the user may choose instead comes before the no, which stays last.
  const scripts = scriptsOf(d);
  // The scripts of each folder the command runs one from, in one answer: allowed for this project.
  const save: Save[] = scripts.map((item) => ({ scope: "project", rule: ruleOf(item) }));
  const names = listed(d.facts.unlisted ?? [], count);
  const extra: Item[] = [
    ...(save.length ? [{ choice: "scripts" as const, save }] : []),
    ...(categoryOf(d) === "tool" && look(d.facts.tool) ? [{ choice: "look" as const }] : []),
    ...(names.length ? [{ choice: "assignable" as const, names }] : []),
    ...(session ? [{ choice: session }] : []),
  ];
  return { items: [...base.slice(0, -1), ...extra, base.at(-1)!], variablesOffered };
}

/** The items of a question when its turn comes: earlier answers in the line may have counted for its variables. The same array when nothing changed. */
export function refreshItems(q: Question, count: Input["count"]): readonly Item[] {
  if (!q.variablesOffered) return q.items;
  const names = listed(q.unlisted, count);
  const shown = q.items.find((item) => item.choice === "assignable");
  if (names.length === (shown?.names.length ?? 0)) return q.items;
  const others = q.items.filter((item) => item.choice !== "assignable");
  if (!names.length) return others;
  const last = others.findIndex((item) => item.choice === "sandbox" || item.choice === "folders" || item.choice === "deny");
  return [...others.slice(0, last), { choice: "assignable", names }, ...others.slice(last)];
}

/**
 * Whether a question may go to the model at all: only one the decision core marked as open to it, and never one about a
 * dangerous operation, protected configuration, a secret or a refused directory. The core already keeps these out; this
 * is a second look.
 */
export function delegateEligible(d: Pick<Decision, "delegable" | "facts">, category: Category): boolean {
  if (!d.delegable || category === "dangerous" || category === "config") return false;
  return !onlyUser(d.facts) && !d.facts.paths.some((path) => path.zone === "secret" || path.zone === "refused");
}

function questionOf({ call, occasion, box, decision: d, look, count }: Parts): Question {
  const category = categoryOf(d);
  const offers = offersOf(d);
  const outside = goesOutside(call, d.facts, box), kept = keptIn(box) && meantOutside(call, d.facts, box);
  const consultable = occasion === "call" && d.delegable;
  const rememberKeys = rememberKeysOf(d);
  return {
    category, offers, consultable,
    notice: !outside ? "none" : box.closesSecrets ? "secrets" : "outside",
    kept, contained: !outside && insideNow(box),
    speaker: consultable && delegateEligible(d, category) ? "delegate-first" : "human",
    // One key does not answer what goes past the usual guards: what can only be allowed once or only by the user, what
    // runs outside the sandbox or was meant to, or what Approve for me did not allow.
    careful: category === "dangerous" || category === "config" || outside || kept || d.once === true || onlyUser(d.facts) || asksUser(occasion),
    askedAgain: occasion === "changed" || occasion === "model-changed",
    ...itemsFor(d, offers, { look, count }, sessionOffer(call, d, box, occasion)),
    ...(rememberKeys ? { rememberKeys } : {}), ...(WARNED.has(d.reason) ? { warning: d.reason } : {}),
    unlisted: d.facts.unlisted ?? [], unseen: d.reason === "unseen-search", pauseOnNo: !(call.tool === "bash" && asksOutside(call)),
  };
}

// ---- The verdict.

/** Whether the call, allowed now and not said to run outside, runs in the sandbox. */
const insideNow = (box: Box) => box.own && box.live && !bypasses(box);

/** One judgement, before it is read. */
interface Parts extends Pick<Input, "call" | "occasion" | "snapshot" | "box" | "look" | "count"> {
  readonly decision: Decision;
  readonly entries: Snapshot["entries"];
  readonly identity?: ToolIdentity;
  readonly outdated?: StoredToolRule;
}

/** Works a value out once, when it is first asked for. */
const once = <T>(work: () => T): (() => T) => { let done: { value: T } | undefined; return () => (done ??= { value: work() }).value; };

/** Who decided, as the log says it. */
const byOf = (reason: Reason) => (reason === "pass-mode" ? "pass" : reason.startsWith("user-") ? "rule" : "default");

function ruleOfCall(parts: Parts): RuleResult {
  const { call, occasion, box, decision: d } = parts;
  if (d.kind === "allow") return { kind: "allow", by: byOf(d.reason) };
  if (d.kind === "deny") {
    const fixed = d.reason === "secret-path" || d.reason === "user-deny-rule";
    return { kind: "deny", how: !fixed && box.level === "strict" ? "strict" : "rule", secret: d.reason === "secret-path", by: d.reason === "user-deny-rule" ? "rule" : "default" };
  }
  const resolution = once((): Resolution => {
    const binding = asksUser(occasion) ? undefined : takenOver(call, d, box);
    return binding ? { kind: "sandbox", binding } : !asksUser(occasion) && inFolders(call, d, box) ? { kind: "folders" } : { kind: "ask" };
  });
  return { kind: d.kind, get resolution() { return resolution(); }, question: once(() => questionOf(parts)) };
}

function verdictOf(parts: Parts): Verdict {
  const { call, occasion, snapshot, box, decision, entries, identity, outdated } = parts;
  // The change is worth a word only when it is the reason for asking.
  const schemaChanged = outdated !== undefined && decision.reason === "no-tool-rule";
  const verdict: Verdict = {
    call, occasion, decision, entries, schemaChanged, version: snapshot.version, paused: snapshot.paused, rule: ruleOfCall(parts),
    ...(identity ? { identity } : {}), ...(schemaChanged && outdated.params ? { allowedWith: outdated.params } : {}),
    terms: once((): Terms => ({ ...(identity ? { source: identity.source, schema: identity.schema } : {}), object: objectOf(decision.facts), insideNow: insideNow(box), keptIn: keptIn(box) })),
    binding: (now, told) => bind(call, decision.facts, now, told),
    forOccasion: (other) => (other === occasion ? verdict : verdictOf({ ...parts, occasion: other })),
  };
  return verdict;
}

/** Judges a call. */
export function judgeCall(input: Input): Verdict {
  const { call, occasion, snapshot, box, identity, look, count } = input;
  return verdictOf({ call, occasion, snapshot, box, identity, look, count, entries: snapshot.entries, ...judge(input) });
}

/** The verdict that stands for an error of ours (`failureDecision`). */
export const failureVerdict = (call: ToolCall, decision: Decision, snapshot: Snapshot, box: Box, look: Input["look"], count: Input["count"]): Verdict =>
  verdictOf({ call, occasion: "call", snapshot, box, look, count, decision, entries: [] });

// ---- Whether an answer still holds.

/**
 * Whether what allows a call (a question about to be shown, Approve for me's answer, the user's, or a yes the user gave
 * before the model made the call again) still does what its question said, judged again: the one check for all of them.
 * The tool, what the call reaches and whether it runs in the sandbox are the same; a rule saved meanwhile does not undo
 * the user's answer, unless it is a secret the call reaches; the question has not become another one (a warning, a
 * protected file); and what a remembering answer stores is still offered, or less of it. Rules that changed elsewhere do
 * not matter to an answer: the user is not asked again for them. A no is not compared: it holds whatever changed.
 * `sessionActivated`: the answer put the sandbox in place, so that is where the question now says the call runs.
 */
export function compare(old: Verdict, now: Verdict, phase: "show" | "delegate" | "answer" | "replay", answer: AnswerValue, sessionActivated = false): boolean {
  if ((phase === "show" || phase === "delegate") && now.version !== old.version) return false;
  if (phase === "show" && now.rule.kind !== old.rule.kind) return false;
  const asked = old.rule.kind === "ask" || old.rule.kind === "confirm" ? old.rule.question() : undefined;
  if (!asked) return false;
  const before = old.terms(), after = now.terms();
  if (before.source !== after.source || before.schema !== after.schema || before.object !== after.object) return false;
  // Where it said the call runs holds to the end (`binding`); in the sandbox only while there is one.
  const outside = !sessionActivated && asked.notice !== "none";
  if ((!outside && after.insideNow) !== (sessionActivated || asked.contained)) return false;
  // What it said of a read-only tool set is still so: that the call stays in and changes nothing, or that it runs outside.
  if ((outside || asked.kept) && after.keptIn !== asked.kept) return false;
  const { rule, decision } = now;
  if (rule.kind === "allow") return true;
  if (rule.kind === "deny") return phase !== "replay" && !rule.secret && answer.by === "user";
  if (categoryOf(decision) !== asked.category || (WARNED.has(decision.reason) && decision.reason !== asked.warning)) return false;
  if (answer.choice !== "session" && answer.choice !== "always" && answer.choice !== "scripts") return true;
  const shown = asked.category === "config" ? protectedFiles(old.decision.facts) : asked.offers.map((offer) => ruleKey(ruleOf(offer)));
  const offered = rememberKeysOf(decision);
  if (!offered?.every((key) => shown.includes(key))) return false;
  // The same words may run a script of another folder: that one was asked about then too.
  return answer.choice !== "scripts" || decision.facts.scriptsAsked.every((script) => old.decision.facts.scriptsAsked.includes(script));
}
