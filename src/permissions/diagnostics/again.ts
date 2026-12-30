/**
 * The export's second look at every saved record: whether a secret is in it that is recognized now, and whether what it
 * names is in the export too. Both change what the record says of itself, and `export` says how, beside what it said before.
 *
 * What is a secret is asked of what hides the records when they are made (`hide.ts`), of names, options, numbers and texts
 * alike: here is only where a record has what.
 */
import { knownWords } from "./command-words.ts";
import { holds, isPlace, type Holds } from "./fields.ts";
import { createHider, nameIn, pathsOfCall, pathsOfRules, type RecordHider } from "./hide.ts";
import { count, type Saved } from "./reader.ts";
import { isScore, judgementIn } from "./scores.ts";
import type { Measure } from "./statistics.ts";

/** What a record names and cannot be understood without. */
export type Needed = "rules" | "tool" | "message" | "earlier-messages" | "delegate-input" | "request";
/** What an export says of a record. `lowered`: by what it holds; `recorded`: each measure that is not as it was saved, whole, as it was. */
export interface Mark { hidden: string[]; lowered: Measure[]; rewritten?: true; missing?: Needed[]; recorded?: Partial<Record<Measure, unknown>> }

const WHY = { hidden: "hidden-in-export", rewritten: "rewritten-in-export", missing: "missing-in-export" } as const;
/** The measures that a kind of record has. */
const MEASURED: Record<string, Measure[] | undefined> = { request: ["decision_replayable", "authorization_context_complete", "operation_evidence_complete"], delegate: ["delegate_input_complete"] };
/** Where records have what was given to a tool, to the rules or by them. There a text is a secret also by its form; elsewhere are names that the records made. */
const GIVEN = /^\/(?:tool_call\/arguments|judged\/offers|input|judgement|saved|delegate|added|removed|description|parameters|annotations|from|rules|entries|tools|assignable|command|why)(?:\/|$)/;
/** The name of another record. It stays, so that the two are found together. */
const LINK = /^[a-z]{1,8}_[0-9a-f]{12,16}(?:\.\d+)?$/;

const pointer = (at: string, name: string | number) => `${at}/${String(name).replaceAll("~", "~0").replaceAll("/", "~1")}`;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
type Message = { id: string; omitted?: string };
const messagesOf = (record: Saved) => record.messages as { current: Message | null; before: Message[]; earlier?: string };
const kept = (messages: readonly (Message | null)[]) => messages.flatMap((one) => (one && one.omitted === undefined ? [one.id] : []));

/** What is in the export, by the computer it comes from, for those that name it. */
export function createIndex() {
  const there = new Set<string>();
  /** The messages that a list of earlier ones names, until all are known. */
  const lists = new Map<string, string>();
  const key = ({ source }: Saved, what: string, id: string) => `${source} ${what} ${id}`;
  return {
    add(record: Saved): void {
      const id = record.id as string;
      if (record.kind === "request") there.add(key(record, "request", id));
      if (record.kind === "delegate" && record.state === "built") there.add(key(record, "delegate-input", id));
      if (record.kind !== "context") return;
      there.add(key(record, record.what as string, id));
      if (record.what === "earlier-messages") lists.set(key(record, "list", id), kept(record.messages as unknown as Message[]).join(" "));
    },
    /** What this record names that is not there: the names, and the measure that is no longer true without them. */
    missing(record: Saved): Map<Needed, { measure: Measure | undefined; names: Set<string> }> {
      const found = new Map<Needed, { measure: Measure | undefined; names: Set<string> }>();
      const need = (what: Needed, id: unknown, measure?: Measure) => {
        if (typeof id !== "string" || there.has(key(record, what, id))) return;
        const { names } = found.get(what) ?? found.set(what, { measure, names: new Set() }).get(what)!;
        names.add(id);
      };
      if (record.kind === "request") {
        const { current, before, earlier } = messagesOf(record);
        need("rules", record.rules, "decision_replayable");
        need("tool", record.tool, "decision_replayable");
        for (const id of kept([current, ...before])) need("message", id, "authorization_context_complete");
        need("earlier-messages", earlier, "authorization_context_complete");
        // Where the record says itself that some were not saved, it cannot be told whether another one is gone since.
        const { why } = record.authorization_context_complete as { why: string[] };
        if (earlier !== undefined && !why.includes("earlier-messages-not-kept")) for (const id of (lists.get(key(record, "list", earlier)) ?? "").split(" ").filter(Boolean)) need("message", id, "authorization_context_complete");
      } else if (["delegate", "rejudged", "decision", "outcome", "failure"].includes(record.kind)) need("request", record.id);
      if (record.kind === "rejudged" || record.kind === "grant") { need("rules", record.rules); need("rules", record.rules_before); }
      if (record.kind === "delegate" && record.state === "sent") need("delegate-input", record.id, "delegate_input_complete");
      if (record.kind === "delegate" && record.state === "reused") need("delegate-input", record.about, "delegate_input_complete");
      return found;
    },
  };
}
export type Index = ReturnType<typeof createIndex>;

/** Looks at every record once more, in the order they were written. */
export function createSecondLook(key: string, index: Index) {
  const hider = createHider(key, { home: "", user: "", host: "" });
  /** What was changed and is named by later records. */
  const changed = new Set<unknown>();
  /** The secrets found in the records of a call, for those that come after: what is sent to the model has some of them hidden already, so there the same value beside one says nothing of what it is. */
  const ofCalls = new Map<string, Map<string, string>>();
  /** Short texts in which nothing was found: most are in many records. */
  const clean = new Set<string>();
  /** How often each measure is no longer what it was; the records that name what is not there, the calls they are of, and how many names of each kind lead nowhere. */
  const totals = { changed: 0, rewritten: 0, lowered: new Map<Measure, number>(), incomplete: 0, calls: new Set<string>(), missing: new Map<Needed, number>() };

  function hidden(record: Saved, hide: RecordHider, found: ReadonlyMap<string, string>): { made: Saved; places: string[] } {
    const places: string[] = [];
    const message = record.what === "message";
    if (record.kind === "request") hide.knowPaths(...pathsOfCall(record.tool_call));
    if (record.kind === "delegate" && record.state === "built") hide.knowPaths(...pathsOfCall((record.input as { tool_call?: unknown }).tool_call));
    if (record.what === "rules") hide.knowPaths(pathsOfRules(record.rules as object));
    const of = String(record.kind === "context" ? record.what : record.kind);
    const look = (value: string | number, at: string, name: string, given: boolean, held?: Holds, known = false): unknown => {
      if (typeof value === "string" && LINK.test(value) && !given && !found.has(value)) return value;
      const command = (held === "command" || held === "end") && typeof value === "string";
      let safe: unknown = command ? undefined : hide.whole(at, value, name, known || isPlace(held, value), given);
      if (safe === undefined && typeof value === "string") {
        // Of a command more is looked at than of another text.
        const seen = !message && !command && !found.size && value.length < 500;
        safe = seen && clean.has(value) ? value : hide.secrets(at, value, message, held);
        if (seen && safe === value && clean.size < 50_000) clean.add(value);
      }
      if (safe === undefined || safe === value) return value;
      places.push(at);
      return safe;
    };
    const judged = judgementIn(record);
    const walk = (value: unknown, at: string, name: string, given: boolean, known = false): unknown => {
      if (judged && typeof value === "number" && at.startsWith(`/${judged}/`) && isScore(at.split("/").slice(2), value)) return value;
      const held = typeof value === "string" || Array.isArray(value) ? holds(of, at.split("/").slice(1)) : undefined;
      if (typeof value === "string" || typeof value === "number") return look(value, at, name, given, held, known);
      if (Array.isArray(value)) {
        const words = held === "words" ? knownWords(value) : [];
        return value.map((item, index) => walk(item, pointer(at, index), nameIn(value, index), given, words[index]));
      }
      if (!isObject(value)) return value;
      return Object.fromEntries(Object.entries(value).map(([key, item]): [string, unknown] => {
        const below = pointer(at, key);
        return [String(look(key, at, "", false)), walk(item, below, key, given || GIVEN.test(below))];
      }));
    };
    const made = walk(record, "", "", false) as Saved;
    // A place stands for all below it: below a name that was replaced, the places would have that name.
    return { made, places: [...new Set(places)].filter((place) => !places.some((above) => place.startsWith(`${above}/`))) };
  }

  return {
    totals,
    /** The record to export: the same object where nothing of it changes. `asSaved`: its line is what this version writes of it. */
    look(record: Saved, asSaved: boolean): Saved {
      const call = record.kind !== "context" && typeof record.id === "string" ? `${record.source} ${record.id}` : undefined;
      const found = (call && ofCalls.get(call)) || new Map<string, string>();
      let { made, places } = hidden(record, hider.record(found), found);
      // Again with every value known, as one found late can be in what comes before it.
      if (found.size) ({ made, places } = hidden(record, hider.record(found), found));
      if (call && found.size) ofCalls.set(call, found);
      const mark: Mark = { hidden: places, lowered: [] };
      const lower = (name: Measure, to: false | "unknown", why: keyof typeof WHY) => {
        const held = made[name] as { value: unknown; why: string[] } | undefined;
        if (!held) return;
        // A reason says that it is one, not how often: what is missing is in `missing`.
        made = { ...made, [name]: { ...held, value: held.value === false ? false : to, why: [...new Set([...held.why, WHY[why]])] } };
        mark.recorded = { [name]: held, ...mark.recorded };
        if (why !== "missing" && !mark.lowered.includes(name)) { mark.lowered.push(name); count(totals.lowered, name); }
      };
      const input = `input ${String(record.id)}`;
      const names = record.kind === "request" ? messagesOf(record) : undefined;
      if (record.kind === "context" && (places.length || !asSaved || (record.what === "earlier-messages" && (record.messages as unknown as Message[]).some(({ id }) => changed.has(id))))) changed.add(record.id);
      if (record.kind === "delegate" && record.state === "built" && (places.length || !asSaved)) changed.add(input);
      if (names) {
        if (places.length) lower("operation_evidence_complete", false, "hidden");
        if (places.length || changed.has(record.rules) || changed.has(record.tool)) lower("decision_replayable", "unknown", "hidden");
        if ([names.earlier, ...[names.current, ...names.before].map((one) => one?.id)].some((id) => changed.has(id))) lower("authorization_context_complete", false, "hidden");
      }
      if (record.kind === "delegate" && record.state === "sent" && changed.has(input)) lower("delegate_input_complete", false, "hidden");
      // Its line said something else too, or in another way: which of it was meant cannot be told.
      if (!asSaved) { mark.rewritten = true; totals.rewritten++; for (const name of MEASURED[record.kind] ?? []) lower(name, false, "rewritten"); }
      const missing = index.missing(record);
      for (const [what, { measure, names }] of missing) { count(totals.missing, what, names.size); if (measure) lower(measure, record.state === "reused" ? "unknown" : false, "missing"); }
      if (missing.size) { mark.missing = [...missing.keys()]; totals.incomplete++; if (typeof record.id === "string") totals.calls.add(`${record.source} ${record.id}`); }
      if (!places.length && !mark.lowered.length && asSaved && !missing.size) return record;
      if (places.length || mark.lowered.length || !asSaved) totals.changed++;
      return { ...made, export: mark };
    },
  };
}
