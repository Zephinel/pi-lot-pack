/**
 * The question about a judged call: what the prompt shows and Approve for me reads, built once from the judgement, and
 * what the steps of the gate's `ask` share while it is asked.
 */
import type { Decision, Facts, Reason, Suggestion } from "../../src/permissions/evaluate/types.ts";
import type { RuleEntry, RuleInput } from "../../src/permissions/rules/store.ts";
import { PI_FILE_TOOLS } from "../../src/permissions/delegate/state.ts";
import type { Decided } from "./delegate.ts";
import { fromHome } from "../shared/paths.ts";
import type { Item, Question, Verdict } from "../../src/permissions/verdict-start.ts";
import { inputLines, labelFor, remembered, ruleFor, subject, text, title, why, type Category, type Choice } from "./copy.ts";
import { summaryOf } from "./gate-log.ts";
import type { GateContext, GateDependencies, GateEvent, Place } from "./gate.ts";

/** A question, as a plain object: the prompt is drawn from it, and later the delegate's input is too. */
export interface AskRequest {
  id: string;
  category: Category;
  reason: Reason;
  tool: string;
  title: string;
  why: string;
  /** The command, or the tool with its target, as the user should see it. */
  summary: string;
  /** The whole command, when `summary` is a shortened one. */
  whole?: string;
  /** The arguments of a tool other than the shell, for the delegate. */
  input?: unknown;
  cwd: string;
  facts: Facts;
  suggestion?: Suggestion;
  /** What else the same command line needs; remembered together with `suggestion`. */
  more?: Suggestion[];
  /** With `more`: every rule a remembering answer would store, one line each, in full. */
  remember?: string[];
  /** One key must not answer it: it goes past the usual guards. */
  careful?: true;
  /** Which options store what `remember` lists, by their words. */
  rememberTitle?: string;
  /** The folder a scripts answer covers, which that option alone stores, under its own heading. */
  scripts?: { title: string; lines: string[] };
  options: { choice: Choice; label: string }[];
  /** Whether the approve-for-me delegate may answer (`Question.speaker`): nothing else decides it. */
  delegable: boolean;
  /** Rules offered instead of `suggestion`. */
  alternatives?: Suggestion[];
  /** An allowed tool whose parameters changed since. */
  schemaChanged?: boolean;
  /** The script that issued a nested call. */
  parent?: string;
  /** The folder as the user reads it, from `~`; `cwd` stays whole for the delegate. */
  place?: string;
  /** A tool's inputs, one line each; `whole` then holds them in full. Not for Pi's shell and file tools, whose summary says it. */
  details?: string[];
  /** The script file the command runs, whose first lines the user can read with the question. */
  script?: { path: string; shown: string };
  /** Lines only the reading view shows, after the question: the script's first lines. */
  readMore?: string[];
  /** What the model said about why it asks, as its own words (the reason it gives to run outside the sandbox). */
  said?: string;
  /** When Pi reads a note with a yes, if not once the call has run. */
  noteHelp?: string;
  /** What allowing it means beyond the usual, shown before the reason in the warning color: running outside the sandbox. Written by `warn` only. */
  readonly warning?: string;
  /** One of the user's allow rules held for the command, and the reason above still asks. */
  overruled?: string;
  /** How often the user allowed this one call at a time before, shown from the third time. */
  habit?: string;
}

export interface Answer {
  choice: Choice | "cancel";
  /** `error`: no way of asking could show the question; nobody answered. */
  by: "user" | "delegate" | "error";
  /** What the user typed for the model: the reason for a no, or a note with a yes to this one call. */
  note?: string;
  /** An answer for the session that could not be put in place: why the call does not run, for the model. */
  notRun?: string;
}

/** The model's ask about a call Approve for me did not allow: its words, what was found. */
export type ToUser = { said: string; found: readonly string[] };

/** A question on its way, from its judgement to its answer: what the steps of `ask` share. */
export interface Asking {
  event: GateEvent;
  context: GateContext;
  v: Verdict;
  place: Place;
  toUser?: ToUser;
  /** What it asks and offers, as decided; `offer` changes what it offers. */
  q: Question;
  /** The one question object: the prompt, Approve for me and the waiting box hold it, and later steps add to it. */
  request: AskRequest;
  /** Approve for me's answer, when it gave one before the user answered. */
  decided?: Decided;
  /** Its answer, when the user did not wait for it: written next to the user's. */
  late?: Promise<unknown>;
  /** Approve for me refused again a call the user allowed after it refused it. */
  heardBefore: boolean;
  /** When the prompt came up, for how long the user took. */
  shown?: number;
}

/** What building a question asks of the gate's dependencies, each of which must answer at once. */
export type QuestionDependencies = Pick<GateDependencies, "environment" | "habit">;

/** The first of the user's allow rules that held for the command and did not let it through (`Decision.overruled`), as saved. */
export function overruledRule(decision: Decision, entries: readonly RuleEntry[]): Extract<RuleInput, { type: "command" }> | undefined {
  const ids = decision.overruled;
  if (!ids?.length) return undefined;
  const found = entries.find((entry) => entry.id !== undefined && ids.includes(entry.id));
  return found?.rule.type === "command" ? found.rule : undefined;
}

/** The options that word the answers offered. */
const optionsFor = (items: readonly Item[], request: Pick<AskRequest, "category" | "suggestion" | "more">, files: readonly string[]): AskRequest["options"] =>
  items.map((item) => ({ choice: item.choice, label: labelFor(item, { category: request.category, offers: request.suggestion ? [request.suggestion, ...(request.more ?? [])] : [], files }) }));
/** The protected files a session answer covers. */
const filesOf = (items: readonly Item[]) => items.flatMap((item) => (item.choice === "session" ? item.save.flatMap(({ rule }) => (rule.type === "file" ? [rule.path] : [])) : []));

/** Whether an answer is kept for later calls: a rule, or variables put on the list. */
const isKept = (item: Item) => "save" in item || item.choice === "assignable";
/**
 * Writes what stands out before the reason, whole, from what the question knows now: that it is asked again, where the
 * command runs and what a remembered answer does there, and what Approve for me found or why it did not answer.
 */
export function warn({ q, toUser, decided, heardBefore, request }: Asking): void {
  const always = request.options.find((option) => option.choice === "always")?.label;
  const lines = [
    q.askedAgain && text.prompt.askedAgain,
    q.notice === "secrets" ? text.sandbox.secretsOpen(always) : q.notice === "outside" ? text.sandbox.runsOutside(always) : q.kept && text.sandbox.staysInside(q.items.some(isKept)),
    toUser && text.delegate.found(toUser.found),
    // Refused again after the user allowed it, or left to the user.
    heardBefore && text.delegate.found(decided?.judgement.flagged ?? []),
    decided?.verdict === "human" && text.delegate.noAnswer(decided.judgement.concerns?.[0]),
  ].filter(Boolean);
  const written: { warning?: string } = request;
  if (lines.length) written.warning = lines.join("\n");
  else delete written.warning;
}

/** Changes what a question on its way offers: the answers and their words together. */
export function offer(asking: Asking, items: readonly Item[]): void {
  asking.q = { ...asking.q, items };
  asking.request.options = optionsFor(items, asking.request, filesOf(items));
  warn(asking);
}

/** The question about a judged call, drawn from its verdict, which decided it: what the prompt shows and Approve for me reads. */
export function question(dependencies: QuestionDependencies, event: GateEvent, context: GateContext, v: Verdict, place: Place, toUser?: ToUser): Asking {
  const q = v.rule.kind === "ask" || v.rule.kind === "confirm" ? v.rule.question() : undefined;
  if (!q) throw new Error("only a call that is asked about has a question");
  const { decision } = v;
  const { category, items } = q;
  const suggestion = q.offers[0];
  const more = q.offers.length > 1 ? q.offers.slice(1) : undefined;
  const alternatives = decision.alternatives;
  // The options name a folder in the home folder from ~; what an answer stores is the suggestion as it is.
  const home = dependencies.environment(context.cwd).home;
  const named = <T extends Suggestion | undefined>(item: T): T => (item && "path" in item && typeof item.path === "string" ? { ...item, path: fromHome(item.path, home) } : item);
  const files = filesOf(items).map((path) => fromHome(path, home));
  const options = optionsFor(items, { category, suggestion, more }, files);
  // What a remembering answer stores, listed only when one is offered and where the options name it in short; judged as the options word it, from ~.
  const remembering = options.filter((option) => option.choice === "session" || option.choice === "always");
  // The folders of a scripts answer, which its fixed words do not name.
  const scriptsOption = options.find((option) => option.choice === "scripts");
  const scripts = scriptsOption ? { title: text.prompt.covers([scriptsOption.label]), lines: (alternatives ?? []).filter((item) => item.kind === "scripts").flatMap((item) => remembered(named(item))) } : undefined;
  const remember = !remembering.length ? [] : category === "config" ? remembered(undefined, [], files) : remembered(named(suggestion), more?.map(named));
  const rememberTitle = text.prompt.covers(remembering.map((option) => option.label));
  const request: AskRequest = {
    id: event.toolCallId, category, reason: decision.reason, tool: decision.facts.tool, title: title(category, decision),
    why: v.schemaChanged ? text.prompt.schemaChanged(v.allowedWith, v.identity?.params) : why(decision.reason, decision.facts, decision.says),
    summary: summaryOf(event, decision.facts), cwd: context.cwd, facts: decision.facts, suggestion, ...(more ? { more } : {}), ...(remember.length ? { remember, rememberTitle } : {}), ...(scripts?.lines.length ? { scripts } : {}),
    options, delegable: q.speaker === "delegate-first", ...(q.careful ? { careful: true } : {}), schemaChanged: v.schemaChanged || undefined,
    ...(alternatives ? { alternatives } : {}),
    parent: event.parentToolCallId, ...(decision.facts.tool === "bash" ? {} : { input: event.input }),
  };
  const command = (event.input as { command?: unknown } | null | undefined)?.command;
  if (decision.facts.tool === "bash" && typeof command === "string" && command.trim() !== request.summary) request.whole = command.trim();
  // What the user reads: the folder from ~, the rules a remembering answer stores likewise, and a tool's inputs.
  request.place = fromHome(context.cwd, home);
  // A script in the folder Pi works in is named from there, else from ~.
  const script = decision.facts.script;
  if (script) request.script = { path: script, shown: script.startsWith(`${context.cwd}/`) ? script.slice(context.cwd.length + 1) : fromHome(script, home) };
  if (decision.facts.tool !== "bash" && !PI_FILE_TOOLS.has(decision.facts.tool) && event.input !== undefined) {
    request.details = inputLines(event.input);
    request.whole = [request.summary, ...inputLines(event.input, true)].join("\n");
  }
  // From the third time the user allows it one call at a time, the question says so when an "Always allow" choice is offered.
  const alwaysLabel = options.find((option) => option.choice === "always")?.label;
  const times = suggestion && !more?.length ? dependencies.habit?.(suggestion, place.project) ?? 0 : 0;
  if (times >= 3 && alwaysLabel) request.habit = text.prompt.habit(subject(named(suggestion)), times, alwaysLabel);
  const overruled = overruledRule(decision, v.entries);
  if (overruled) request.overruled = text.prompt.overruled(ruleFor(overruled, home), decision.kind === "confirm");
  // What running outside means comes first and stands out, and the title says it.
  // Without the sandbox mode nobody chose a sandbox: the question says what the call opens.
  if (q.notice !== "none") request.title = q.notice === "secrets" ? text.sandbox.secretsOpenTitle : text.sandbox.outsideTitle;
  // Why the model asked to run it outside, in its own words, one line of plain text: the user reads it as the model's.
  const reason = (event.input as { outsideSandbox?: unknown; outsideReason?: unknown } | null | undefined);
  if ((q.notice !== "none" || q.kept) && reason?.outsideSandbox === true && typeof reason.outsideReason === "string") {
    const said = reason.outsideReason.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
    if (said) request.said = text.sandbox.modelSays(said.length > 200 ? `${said.slice(0, 199)}…` : said);
  }
  if (toUser) {
    request.noteHelp = text.prompt.noteFirst;
    request.said = text.delegate.piSays(toUser.said);
  }
  const asking: Asking = { event, context, v, place, toUser, q, request, heardBefore: false };
  warn(asking);
  return asking;
}
