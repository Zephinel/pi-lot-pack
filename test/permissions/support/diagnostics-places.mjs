// The places in which the records of permission diagnostics have a command, each looked at alone, and what a command has to
// read like after that. No command is run.
import { createHider } from "../../../src/permissions/diagnostics/hide.ts";

export const NAME = "SECRET_[0-9a-f]{12}";
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A form with X as it has to be left. Of what is given to the first name all can be hidden as one value, also a name in it. */
export const left = (form) => {
  const [, before, inner, after] = /^((?:.*\s)?(?:--)?\w+=)([\w.=]+=)(X.*)$/s.exec(form) ?? [, form, "", ""];
  const source = (text) => text.split("X").map(literal).join(NAME);
  return new RegExp(`^${source(before)}${inner && `(?:${literal(inner)})?`}${source(after)}$`);
};
/** The same as it was made for the model, where a value that is given to a name was hidden before it was sent. */
export const asSent = (form) => new RegExp(left(form).source.replaceAll(NAME, `(?:${NAME}|\\S{2}\\*{6}\\S{2})`));
export const hider = () => createHider("0".repeat(64), { home: "", user: "", host: "" }).record();
export function made(of, place, given) {
  const hide = hider();
  return { is: hide.finish(hide.field(place.join("."), given, of, ...place)), losses: hide.losses };
}
export const PLACES = {
  request: (command) => made("request", ["tool_call", "command"], { text: command }).is.text, delegate: (command) => made("delegate", ["input", "tool_call"], { command }).is.command, offer: (command) => made("request", ["judged", "offers"], [{ text: command }]).is[0].text,
  exact: (command) => made("rules", [], { rules: { commands: [{ exact: command }] } }).is.rules.commands[0].exact, saved: (command) => made("decision", ["saved"], [{ rule: { exact: command } }]).is[0].rule.exact, granted: (command) => made("grant", ["added"], [{ rule: { exact: command } }]).is[0].rule.exact,
};
export const PREFIXES = { rule: (words) => made("rules", [], { rules: { commands: [{ prefix: words }] } }).is.rules.commands[0].prefix, entry: (words) => made("rules", [], { entries: [{ rule: { prefix: words } }] }).is.entries[0].rule.prefix, offer: (words) => made("request", ["judged", "offers"], [{ prefix: words }]).is[0].prefix };
