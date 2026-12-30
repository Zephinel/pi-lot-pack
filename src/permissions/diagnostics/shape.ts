/**
 * Whether a saved record has the form that its readers count on. Only what they use is looked at, and only as far as a
 * record can have it: what was given to a tool can be anything, and a part of it can be left out. A kind that is not known
 * here is left to those who know it.
 */
type Check = (value: unknown) => boolean;
type Fields = Record<string, unknown>;

const text: Check = (value) => typeof value === "string";
const number: Check = (value) => typeof value === "number";
const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const maybe = (check: Check): Check => (value) => value === undefined || check(value);
const list = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
const either = (...checks: Check[]): Check => (value) => checks.some((check) => check(value));
const has = (fields: Record<string, Check>): Check => (value) => isObject(value) && Object.entries(fields).every(([name, check]) => check(value[name]));
const nothing: Check = (value) => value === null;
/** The name of another record, or why there is none. */
const name = either(text, has({ unknown: text }));
const measure = has({ value: (value) => typeof value === "boolean" || value === "unknown", why: list(text) });
const said = has({ id: text, omitted: maybe(text) });

const CONTEXTS: Record<string, Check> = {
  rules: has({ rules: isObject }), tool: has({ name: text }), message: either(has({ text }), has({ omitted: text })), "earlier-messages": has({ messages: list(said) }),
};
const STEPS: Record<string, Check> = { built: has({ input: isObject }), sent: has({ delegate_input_complete: measure }), reused: has({ about: name }) };
const of = (checks: Record<string, Check>, which: unknown): Check => (typeof which === "string" && Object.hasOwn(checks, which) ? checks[which]! : () => true);
const KINDS: Record<string, Check> = {
  context: (value) => has({ id: text, what: text })(value) && of(CONTEXTS, (value as Fields).what)(value),
  request: has({
    id: text, rules: name, tool: text, sample: isObject, tool_call: has({ tool: text }), judged: either(nothing, isObject), losses: maybe(list(isObject)),
    messages: has({ current: either(nothing, said), before: list(said), earlier: maybe(text) }),
    decision_replayable: measure, authorization_context_complete: measure, operation_evidence_complete: measure,
  }),
  delegate: (value) => has({ id: text, state: text, delegate_input_complete: maybe(measure) })(value) && of(STEPS, (value as Fields).state)(value),
  rejudged: has({ id: text, rules: text }), grant: has({ rules: text, rules_before: text }),
  decision: has({ id: text, outcome: text }), outcome: has({ id: text }), failure: has({ id: text }),
  gap: has({ since: text, counts: (value) => isObject(value) && Object.values(value).every(number) }), tally: has({ counts: list(has({ tool: text, count: number })) }),
};
/** Far more than a record has: what goes deeper cannot be walked through. */
const DEEPEST = 100;
const within = (value: unknown, levels: number): boolean => typeof value !== "object" || value === null || (levels > 0 && Object.values(value).every((item) => within(item, levels - 1)));

export const wellFormed = (record: Fields): boolean => of(KINDS, record.kind)(record) && within(record, DEEPEST);
