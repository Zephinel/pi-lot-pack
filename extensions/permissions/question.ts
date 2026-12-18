/**
 * The question about a judged call: what the prompt shows and Approve for me reads, built once from the judgement, and
 * what the steps of the gate's `ask` share while it is asked.
 */
import type { Decision, Facts, Reason, Rules, Suggestion } from "../../src/permissions/evaluate/types.ts";
import type { ToolIdentity } from "../../src/permissions/catalog.ts";
import type { RuleEntry, RuleInput } from "../../src/permissions/rules/store.ts";
import { PI_FILE_TOOLS } from "../../src/permissions/delegate/state.ts";
import type { Decided } from "./delegate.ts";
import { fromHome } from "../shared/paths.ts";
import { categoryOf, inputLines, options, remembered, ruleFor, subject, text, title, why, type Category, type Choice, type SessionOffer } from "./copy.ts";
import { protectedFiles } from "./answers.ts";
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
  /** Whether the approve-for-me delegate may answer. */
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
  /** What allowing it means beyond the usual, shown before the reason in the warning color: running outside the sandbox. */
  warning?: string;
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

export interface Judged {
  decision: Decision;
  version: number;
  identity?: ToolIdentity;
  schemaChanged: boolean;
  /** The parameter names the tool had when it was allowed. */
  allowedWith?: readonly string[];
  /** The rules it was judged with: an answer that replaces one saved after them says so. */
  entries: readonly RuleEntry[];
  /** The permission mode it was judged in: only Strict turns a question into a refusal. */
  level: Rules["level"];
  /** What the call was asked about before changed while that question was open: this question says so. */
  askedAgain?: true;
}

/** The model's ask about a call Approve for me did not allow: its words, what was found, and who hears where the question said the call runs and the note the user added to a yes. */
export type ToUser = { said: string; found: readonly string[]; told?: (outside: boolean) => void; noted?: (note: string) => void };

/** A question on its way, from its judgement to its answer: what the steps of `ask` share. */
export interface Asking {
  event: GateEvent;
  context: GateContext;
  judged: Judged;
  place: Place;
  toUser?: ToUser;
  /** The one question object: the prompt, Approve for me and the waiting box hold it, and later steps add to it. */
  request: AskRequest;
  category: Category;
  suggestion?: Suggestion;
  more?: Suggestion[];
  /** Names outside the whitelist the call is asked about for, and those of them that may go on the list now (2.1). */
  unlisted: readonly string[];
  listable: string[];
  /** Which of `unlisted` may go on the list, counted now. */
  counted: () => string[];
  /** The options shown, for the names that may go on the list. */
  optionsFor: (listable: string[]) => AskRequest["options"];
  runsOutside: boolean;
  /** Where the call runs once allowed, as the question shows it: compared when it is answered. */
  sandboxed: { outside: boolean; contained: boolean };
  /** What the question offers for the session: compared when it is shown and when it is answered. */
  session?: SessionOffer;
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
export type QuestionDependencies = Pick<GateDependencies, "environment" | "assignable" | "lookOffer" | "habit" | "outside" | "inside" | "closesSecrets" | "sessionOffer">;

/** The question about a judged call, built once: what the prompt shows and Approve for me reads. */
/** The first of the user's allow rules that held for the command and did not let it through (`Decision.overruled`), as saved. */
export function overruledRule(decision: Decision, entries: readonly RuleEntry[]): Extract<RuleInput, { type: "command" }> | undefined {
  const ids = decision.overruled;
  if (!ids?.length) return undefined;
  const found = entries.find((entry) => entry.id !== undefined && ids.includes(entry.id));
  return found?.rule.type === "command" ? found.rule : undefined;
}

export function question(dependencies: QuestionDependencies, event: GateEvent, context: GateContext, judged: Judged, place: Place, toUser?: ToUser): Asking {
  const { decision } = judged;
  const category = categoryOf(decision);
  // A rule that says "ask every time" gets no offer to remember. A decision that can only be answered once has none
  // by its type.
  const suggestion = decision.reason === "user-ask-rule" ? undefined : decision.suggestion;
  const more = suggestion ? decision.more : undefined;
  const files = protectedFiles(decision.facts).map((path) => fromHome(path, dependencies.environment(context.cwd).home));
  // From the third question asked only because of a name outside the whitelist, it may go on the list (2.1).
  // Worked out again when the question is shown: earlier answers in the line may have counted.
  const unlisted = decision.facts.unlisted ?? [];
  const countedNow = () => unlisted.filter((name) => (dependencies.assignable?.count(name) ?? 0) >= 2);
  const alternatives = decision.alternatives;
  const listable = countedNow();
  // The options name a folder in the home folder from ~; what an answer stores is the suggestion as it is.
  const home = dependencies.environment(context.cwd).home;
  const named = <T extends Suggestion | undefined>(item: T): T => (item && "path" in item && typeof item.path === "string" ? { ...item, path: fromHome(item.path, home) } : item);
  const lookOffered = category === "tool" && dependencies.lookOffer?.(decision.facts.tool) === true;
  // The model's ask about a call Approve for me refused is about this call only.
  const session = toUser ? undefined : dependencies.sessionOffer?.(decision, event);
  // The options shown, built in one place: a once-only question keeps only the answers that save nothing.
  // What an answer may do follows from them (`valid`).
  const optionsFor = (listable: string[]) => {
    const all = options(category, named(suggestion), files, more?.map(named), alternatives?.map(named), lookOffered, listable, session);
    return decision.once ? all.filter((option) => option.choice === "once" || option.choice === "deny" || option.choice === "deny-stop") : all;
  };
  const offered = () => optionsFor(listable);
  // What a remembering answer stores, listed only when one is offered and where the options name it in short; judged as the options word it, from ~.
  const remembers = offered().some((option) => option.choice === "session" || option.choice === "always");
  // The folder of a scripts answer, which its fixed words do not name.
  const scriptsOption = offered().find((option) => option.choice === "scripts");
  const scripts = scriptsOption ? { title: text.prompt.covers([scriptsOption.label]), lines: (alternatives ?? []).filter((item) => item.kind === "scripts").flatMap((item) => remembered(named(item))) } : undefined;
  const remember = !remembers ? [] : category === "config" ? remembered(undefined, [], files) : remembered(named(suggestion), more?.map(named));
  const rememberTitle = text.prompt.covers(offered().filter((option) => option.choice === "session" || option.choice === "always").map((option) => option.label));
  const request: AskRequest = {
    id: event.toolCallId, category, reason: decision.reason, tool: decision.facts.tool, title: title(category, decision.facts.tool),
    why: judged.schemaChanged ? text.prompt.schemaChanged(judged.allowedWith, judged.identity?.params) : why(decision.reason, decision.facts),
    summary: summaryOf(event, decision.facts), cwd: context.cwd, facts: decision.facts, suggestion, ...(more ? { more } : {}), ...(remember.length ? { remember, rememberTitle } : {}), ...(scripts?.lines.length ? { scripts } : {}),
    options: offered(), delegable: decision.delegable, schemaChanged: judged.schemaChanged || undefined,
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
  const alwaysLabel = request.options.find((option) => option.choice === "always")?.label;
  const times = suggestion && !more?.length ? dependencies.habit?.(suggestion, place.project) ?? 0 : 0;
  if (times >= 3 && alwaysLabel) request.habit = text.prompt.habit(subject(named(suggestion)), times, alwaysLabel);
  const overruled = overruledRule(decision, judged.entries);
  if (overruled) request.overruled = text.prompt.overruled(ruleFor(overruled, home), decision.kind === "confirm");
  const runsOutside = dependencies.outside?.(event, decision) === true;
  /** Where the call runs once allowed, as the question shows it: compared when it is answered. */
  const sandboxed = { outside: runsOutside, contained: !runsOutside && dependencies.inside?.(event) === true };
  toUser?.told?.(runsOutside);
  // What running outside means comes first and stands out, and the title says it.
  if (runsOutside) {
    // Without the sandbox mode nobody chose a sandbox: the question says what the call opens.
    const open = dependencies.closesSecrets?.() === true;
    request.title = open ? text.sandbox.secretsOpenTitle : text.sandbox.outsideTitle;
    request.warning = open ? text.sandbox.secretsOpen(alwaysLabel) : text.sandbox.runsOutside(alwaysLabel);
    request.careful = true;
  }
  // Why the model asks to run it outside, in its own words, one line of plain text: the user reads it as the model's.
  const reason = (event.input as { outsideSandbox?: unknown; outsideReason?: unknown } | null | undefined);
  if (runsOutside && reason?.outsideSandbox === true && typeof reason.outsideReason === "string") {
    const said = reason.outsideReason.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
    if (said) request.said = text.sandbox.modelSays(said.length > 200 ? `${said.slice(0, 199)}…` : said);
  }
  // One key does not answer what can only be allowed once, or what Approve for me did not allow.
  if (decision.once) request.careful = true;
  // Asked again because the call changed while the user answered: first, so that the new answer is read as one.
  if (judged.askedAgain) request.warning = [text.prompt.askedAgain, request.warning].filter(Boolean).join("\n");
  if (toUser) {
    request.noteHelp = text.prompt.noteFirst;
    request.careful = true;
    // What running outside means stays, before what Approve for me found.
    request.warning = [request.warning, text.delegate.found(toUser.found)].filter(Boolean).join("\n");
    request.said = text.delegate.piSays(toUser.said);
  }
  return { event, context, judged, place, toUser, request, category, suggestion, more, unlisted, listable, counted: countedNow, optionsFor, runsOutside, sandboxed, heardBefore: false, ...(offered().some((option) => option.choice === session) ? { session } : {}) };
}
