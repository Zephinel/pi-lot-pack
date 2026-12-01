/**
 * What an answer may do, which follows from the question shown: whether it is one at all, the rules it stores, and
 * whether it still holds when the call is judged again as it is answered. Pure: the gate acts on what it says.
 */
import type { Decision, Reason, Suggestion } from "../../src/permissions/evaluate/types.ts";
import type { RuleInput, Scope } from "../../src/permissions/rules/store.ts";
import { ruleKey, ruleOf } from "../../src/permissions/rules/model.ts";
import { categoryOf, type Choice } from "./copy.ts";
import type { GateEvent } from "./gate.ts";
import type { Answer, AskRequest, Judged } from "./question.ts";

/** Every protected file a question is about: one answer covers them all. */
export const protectedFiles = (facts: Decision["facts"]) => [...new Set(facts.paths.filter((path) => path.zone === "config").map((path) => path.resolved))];

export function rulesFor(request: AskRequest, choice: Choice): { scope: Scope; rule: RuleInput }[] {
  // The one place rules are made from an answer, which is one of the options shown (see `valid`): a once-only
  // question shows none that remembers.
  // A directory's scripts are allowed for this project.
  const scripts = choice === "scripts" ? request.alternatives?.find((item) => item.kind === "scripts") : undefined;
  if (scripts) return [{ scope: "project", rule: ruleOf(scripts) }];
  if (choice !== "session" && choice !== "always") return [];
  if (request.category === "config") {
    return protectedFiles(request.facts).map((path) => ({ scope: "session", rule: { type: "file", path } }));
  }
  // What the question offered was checked when it was answered (`keeps`): it is for the tool as it is now.
  return (request.suggestion ? [request.suggestion, ...(request.more ?? [])] : []).map((suggestion) => {
    const rule = ruleOf(suggestion);
    return { scope: choice === "session" ? "session" : rule.type === "command" ? "project" : "global", rule };
  });
}

/**
 * What an answer may do follows from the question shown, here and nowhere else: an answer
 * that allows is one of the options shown; a no, in any of its ways, can always be given, as the prompt always offers
 * it. One not given by the user allows once or says no, and never makes a rule (hard gate 7). Any other answer is
 * none: the next responder is asked.
 */
export const NO: ReadonlySet<Answer["choice"]> = new Set(["deny", "deny-stop", "cancel"]);
export const valid = (request: AskRequest, answer: Answer) => NO.has(answer.choice)
  || (request.options.some((option) => option.choice === answer.choice) && (answer.by === "user" || answer.choice === "once"));

/** What a remembering answer would store, by rule, from a judgement: none when its question offers no such answer. */
const rememberable = (decision: Decision): string[] | undefined => {
  if (decision.once || decision.reason === "user-ask-rule") return undefined;
  if (categoryOf(decision) === "config") return protectedFiles(decision.facts);
  const offered = decision.suggestion ? [decision.suggestion, ...(decision.more ?? [])] : [];
  return offered.length ? offered.map((item) => ruleKey(ruleOf(item))) : undefined;
};
/** Questions that warn of something an earlier question about the same call did not. */
const WARNED: ReadonlySet<Reason> = new Set(["dangerous-command", "protected-config", "secret-guess", "deny-rule-guess", "unseen-search"]);
/** What a rule decides, to tell one that replaces another from one that is the same. */
export const effectOf = (rule: RuleInput) => ("decision" in rule ? rule.decision : "access" in rule ? rule.access : "");
const objectOf = (decision: Decision) => JSON.stringify([decision.facts.paths.map((path) => [path.access, path.resolved]), decision.facts.commands.map((command) => command.words)]);

/**
 * Whether an answer that allows still does what its question said, judged again when it is given: the decision
 * is made then. The tool, what the call reaches and whether it runs in the sandbox are the same; a rule
 * saved meanwhile does not undo the answer, unless it is a secret the call reaches (hard gate 1); the question has not
 * become another one (a warning, a protected file); and what a remembering answer stores is still offered, or less of
 * it. Rules that changed elsewhere do not matter: the user is not asked again for them.
 */
export function keeps(answer: Answer, request: AskRequest, judged: Judged, again: Judged, sandboxed: { outside: boolean; contained: boolean }, event: GateEvent, inside: (event: GateEvent) => boolean | undefined): boolean {
  const before = judged.identity, now = again.identity;
  if (before?.source !== now?.source || before?.schema !== now?.schema) return false;
  if (objectOf(judged.decision) !== objectOf(again.decision)) return false;
  // Where it said the call runs holds to the end (`onAllowed`); in the sandbox only while there is one.
  if ((!sandboxed.outside && inside(event) === true) !== sandboxed.contained) return false;
  const decision = again.decision;
  if (decision.kind === "allow") return true;
  if (decision.kind === "deny") return decision.reason !== "secret-path" && answer.by === "user";
  if (categoryOf(decision) !== request.category || (WARNED.has(decision.reason) && decision.reason !== request.reason)) return false;
  if (answer.choice === "scripts") {
    const scripts = (item: Suggestion | undefined) => (item ? JSON.stringify(ruleOf(item)) : undefined);
    return scripts(decision.alternatives?.find((item) => item.kind === "scripts")) === scripts(request.alternatives?.find((item) => item.kind === "scripts"));
  }
  if (answer.choice !== "session" && answer.choice !== "always") return true;
  const shown = request.category === "config" ? protectedFiles(request.facts) : (request.suggestion ? [request.suggestion, ...(request.more ?? [])] : []).map((item) => ruleKey(ruleOf(item)));
  const offered = rememberable(decision);
  return offered !== undefined && offered.every((key) => shown.includes(key));
}
