/**
 * Counts what permission diagnostics saved. Only numbers, times and the fixed words of the records come out of it: no
 * command, message, path or name. What the records do not say is counted as not known, never worked out.
 */
import { count, readLines, recordOf, savedFiles, type Bad, type Found, type Saved, type SavedFile } from "./reader.ts";

type Counts = Map<string, number>;
export type Group = "bash" | "files" | "builtin" | "extension" | "unknown";
export const MEASURES = ["decision_replayable", "authorization_context_complete", "operation_evidence_complete", "delegate_input_complete"] as const;
export type Measure = (typeof MEASURES)[number];
/** Who decided a call and how; `none`: no decision is saved. `auto`: rules, defaults, the sandbox or You Shall Pass. */
export type Decided = `${"auto" | "delegate" | "user"}-${"allow" | "deny"}` | "none";

/** What is kept of a call until all of its window's records are read. */
interface Call { asks: boolean; group: Group; decided: Decided; ended: "ok" | "error" | "not-started" | "unknown"; entered?: true; sent?: true; reused?: true }

const groupOf = (name: unknown, kind?: unknown): Group => (kind === "extension" || kind === "mcp" ? "extension" : name === "bash" ? "bash" : ["read", "write", "edit"].includes(name as string) ? "files" : kind === "builtin" || ["grep", "find", "ls"].includes(name as string) ? "builtin" : "unknown");
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []);

export function createStatistics() {
  const totals = {
    records: 0, first: undefined as string | undefined, last: undefined as string | undefined,
    /** Every call that was checked, and those of them that were only counted; and what the model asked the user about a refused one. */
    calls: 0, counted: 0, modelAsks: 0, questions: 0,
    decided: new Map<Decided, number>(), ended: new Map<Call["ended"], number>(), tools: new Map<Group, number>(),
    /** Calls that Approve for me was prepared for, was asked about and had judged before; requests to its model; its refusals that the user did not follow. */
    entered: 0, sentCalls: 0, sent: 0, reused: 0, overruled: 0,
    measures: new Map(MEASURES.map((name) => [name, { yes: 0, no: 0, unknown: 0, why: new Map() as Counts }])),
    /** Requests in which something is hidden, cut or left out; and those whose rules, tool or messages are not in the files. */
    lost: new Map<"hidden" | "cut" | "omitted", number>(), missing: 0,
    /** Records that were not saved, by why; and the latest of them that has a failed write: all of it was lost between these times. */
    gaps: new Map() as Counts, failed: undefined as { from: string; to: string } | undefined,
    bad: new Map<Bad, number>(), unfinished: 0,
  };
  let of = "";
  /** What one window wrote of one collection: the calls, what they refer to, and its tools by name. */
  let calls = new Map<unknown, Call>();
  let contexts = new Map<unknown, Group | undefined>();
  let tools = new Map<unknown, Group>();

  function settle(): void {
    for (const { asks, group, decided, ended, entered, sent, reused } of calls.values()) {
      if (entered) totals.entered++;
      if (sent) totals.sentCalls++;
      if (reused) totals.reused++;
      if (asks) { totals.modelAsks++; continue; }
      totals.calls++;
      count(totals.tools, group);
      count(totals.decided, decided);
      if (decided.endsWith("allow")) count(totals.ended, ended);
    }
    [calls, contexts, tools] = [new Map(), new Map(), new Map()];
  }
  function measure(record: Saved, name: Measure): void {
    const held = record[name] as { value?: unknown; why?: unknown } | undefined;
    const into = totals.measures.get(name)!;
    into[held?.value === true ? "yes" : held?.value === false ? "no" : "unknown"]++;
    if (held?.value !== true && Array.isArray(held?.why)) for (const why of held.why) count(into.why, String(why));
  }
  function request(record: Saved): void {
    const { current, before, earlier } = (record.messages ?? {}) as { current?: unknown; before?: unknown; earlier?: unknown };
    const said = listOf([current, ...listOf(before)]).filter((one) => one.omitted === undefined).map((one) => one.id);
    if ([record.rules, record.tool, earlier].some((id) => typeof id === "string" && !contexts.has(id)) || said.some((id) => !contexts.has(id))) totals.missing++;
    const name = (record.tool_call as { tool?: unknown } | undefined)?.tool;
    calls.set(record.id, { asks: (record.sample as { why?: unknown } | undefined)?.why === "asked-by-the-model", group: contexts.get(record.tool) ?? groupOf(name), decided: "none", ended: "unknown" });
    for (const one of MEASURES.slice(0, 3)) measure(record, one);
    for (const what of new Set(listOf(record.losses).map((loss) => (loss.what === "hidden" || loss.what === "cut" ? loss.what : "omitted")))) count(totals.lost, what);
  }
  function step(record: Saved, call: Call | undefined): void {
    if (record.state === "sent") { totals.sent++; measure(record, "delegate_input_complete"); }
    if (!call || record.state === "not-built") return;
    call.entered = true;
    if (record.state === "sent") call.sent = true;
    if (record.state === "reused") call.reused = true;
  }

  return {
    /** The records of one window come together, in the order in which it wrote them. */
    add(record: Saved, { batch, writer }: Pick<SavedFile, "batch" | "writer">): void {
      if (of !== (of = `${batch} ${writer}`)) settle();
      totals.records++;
      if (totals.first === undefined || record.time < totals.first) totals.first = record.time;
      if (totals.last === undefined || record.time > totals.last) totals.last = record.time;
      const call = calls.get(record.id);
      switch (record.kind) {
        case "context": {
          const group = record.what === "tool" ? groupOf(record.name, record.tool_kind) : undefined;
          contexts.set(record.id, group);
          if (group) tools.set(record.name, group);
          break;
        }
        case "request": request(record); break;
        case "delegate": step(record, call); break;
        case "decision":
          if (record.shown === true) totals.questions++;
          if (record.overruled_delegate === true) totals.overruled++;
          if (call) call.decided = `${record.by === "user" || record.by === "delegate" ? record.by : "auto"}-${record.outcome === "allow" ? "allow" : "deny"}`;
          break;
        case "outcome":
          if (call) call.ended = record.result === "no-error" ? "ok" : record.result === "error" ? "error" : record.started === false ? "not-started" : "unknown";
          break;
        case "tally":
          // Only calls that were allowed automatically are left to chance.
          for (const { tool, count: more } of listOf(record.counts)) if (typeof more === "number") { totals.calls += more; totals.counted += more; count(totals.decided, "auto-allow", more); count(totals.tools, tools.get(tool) ?? groupOf(tool), more); }
          break;
        case "gap":
          for (const [why, more] of Object.entries(record.counts ?? {})) if (typeof more === "number") { count(totals.gaps, why, more); if (why === "unwritable" && !(totals.failed && totals.failed.to > record.time)) totals.failed = { from: String(record.since), to: record.time }; }
      }
    },
    bad(why: Bad): void { count(totals.bad, why); },
    unfinished(bytes: number): void { if (bytes) totals.unfinished++; },
    totals(): typeof totals { settle(); return totals; },
  };
}
export type Totals = ReturnType<ReturnType<typeof createStatistics>["totals"]>;
export interface Statistics extends Totals { batches: number; files: number; left: Found["left"] }

export async function statisticsOf(root: string, signal?: AbortSignal): Promise<Statistics> {
  const { files, batches, left } = await savedFiles(root);
  const statistics = createStatistics();
  for (const file of files) statistics.unfinished(await readLines(file, (line) => { const record = recordOf(line, file); if (typeof record === "string") statistics.bad(record); else statistics.add(record, file); }, signal));
  return { ...statistics.totals(), batches, files: files.length, left };
}
