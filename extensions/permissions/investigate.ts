/**
 * A look at a tool's code: a model reads the directories the user confirmed, in the
 * background, and reports which of the tool's inputs are paths and what rule fits. It runs in a Pi
 * session held in memory: no extension is loaded in it, nothing of the user's settings or credentials is
 * read for it, and every model call goes through the registry of the session the user is in. The only
 * tools in it are Pi's read, ls and find, given file operations that keep to the confirmed directories,
 * and one to report with. What comes back is a suggestion; nothing here writes a rule.
 */
import {
  createAgentSession, createExtensionRuntime, createFindToolDefinition, createLsToolDefinition, createReadToolDefinition, defineTool,
  ModelRuntime, SessionManager, SettingsManager, type ExtensionContext, type ResourceLoader, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";

import { randomUUID } from "node:crypto";

import { findOperations, lsOperations, ownDependencies, readOperations, type ReadScope } from "../../src/investigation/scope.ts";
import { redactText } from "../../src/redact/index.ts";

/**
 * A file the model reads, with secrets hidden before it goes to the model the user chose: text only; a file with
 * a zero byte, such as an image, is passed as it is. Line breaks stay, so the model's line numbers stay right.
 */
function redactedReads<T extends { readFile(path: string): Promise<Buffer> }>(operations: T): T {
  return { ...operations, readFile: async (path: string) => { const bytes = await operations.readFile(path); return bytes.includes(0) ? bytes : Buffer.from(redactText(bytes.toString("utf8")), "utf8"); } };
}
import { readFileSync } from "node:fs";

import type { Outcome, Finding, Investigation } from "../../src/investigation/store.ts";
import { documentOf } from "../../src/permissions/storage/document.ts";
import { createKept, type DocumentWrite } from "../../src/permissions/storage/kept.ts";
import { fromSystem } from "../../src/permissions/system-error.ts";
import { text } from "./copy.ts";
import { LOOK_IDLE_MINUTES } from "./delegate-copy.ts";
import { toModel } from "./model-copy.ts";
import { onStop } from "../shared/stop.ts";

// The SDK's own types, taken from the functions that use them, so a change in Pi shows when this is compiled.
type Model = NonNullable<ExtensionContext["model"]>;
type Registry = Pick<ExtensionContext["modelRegistry"], "stream" | "streamSimple">;
type ThinkingLevel = NonNullable<NonNullable<Parameters<typeof createAgentSession>[0]>["thinkingLevel"]>;
type Credentials = NonNullable<NonNullable<Parameters<typeof ModelRuntime.create>[0]>["credentials"]>;
type Provider = Parameters<ModelRuntime["registerNativeProvider"]>[0];

export interface Job {
  tool: string;
  identity: { source: string; schema: string; params: string[] };
  description: string;
  parameters: unknown;
  roots: string[];
  model: Model;
  thinking: ThinkingLevel;
  registry: Registry;
  /** What an earlier look found, when this one reads more. */
  earlier?: Finding;
  /** Asked for on the tool sets' page. */
  fromToolSets?: boolean;
}

export interface InvestigationsOptions {
  file: string;
  /** Files the user's rules keep from Pi, which the model does not get either. */
  kept: (absolute: string) => boolean;
  /** Called when a look starts, ends or changes; and with a line for the user when one ends. */
  onChange: (message?: { text: string; type: "info" | "warning" }) => void;
  /** Called when a look has ended, nothing reads and something waits for a decision. */
  onEnded?: () => void;
  /** How long a look may get nothing from its session, in milliseconds. A test sets it. */
  idleMs?: number;
}

/**
 * What a look said and read, as Pi's session reported it, for the live view: the model's messages and each read,
 * a message's updates kept as its latest. Only in memory, for as long as Pi runs; never written.
 */
export interface Transcript {
  tool: string;
  model: string;
  cwd: string;
  /** The tools the model has, for drawing their calls as Pi does. */
  definitions: Record<string, ToolDefinition>;
  events: readonly unknown[];
  /** `failed`: it ended without a result, not stopped by the user; the view offers to try again. */
  state: "reading" | "done" | "failed" | "stopped";
  /** Asked for on the tool sets' page: its result waits for no decision. */
  fromToolSets: boolean;
  /** When it has ended: what came of it, in the words the user is told. */
  ended?: string;
  /** Called with each new event, and once with none when the look ends. Returns the way to stop listening. */
  subscribe(listener: (event?: unknown) => void): () => void;
}
/**
 * The looks of this round: from the first that starts while none reads and nothing waits for a decision, until the next
 * such start. The live view, its counts and the window for deciding all come from it, so they cannot disagree (user,
 * A view of 10, a window of 22).
 */
export interface LookRound {
  looks(): readonly Transcript[];
  /** Tells `watcher` when a look starts, ends or changes; returns the way to stop. */
  watch(watcher: () => void): () => void;
}
/** Why a look was ended before it finished: these are its stored reasons. */
type LookEnd = "stopped" | "closed" | "no-response" | "same-files";
const SHOWN = new Set(["message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_update", "tool_execution_end"]);

/** Turns in a row that read nothing new before the model is asked to report, and after that before it is stopped. */
const STALE = 3;
const PROVIDER = "permissions-investigation";

const FACT = ["yes", "no", "unknown"];
const REPORT_SCHEMA = {
  type: "object",
  properties: {
    pathFields: { type: "array", items: { type: "string" } },
    readFields: { type: "array", items: { type: "string" } },
    recommend: { type: "string", enum: ["allow", "ask"] },
    changes: { type: "string", enum: FACT },
    sendsOut: { type: "string", enum: FACT },
    summary: { type: "string" },
    evidence: { type: "array", items: { type: "object", properties: { file: { type: "string" }, line: { type: "number" }, note: { type: "string" } }, required: ["file", "line", "note"] } },
    unsure: { type: "array", items: { type: "string" } },
    dependencies: { type: "array", items: { type: "string" } },
  },
  required: ["pathFields", "recommend", "summary", "evidence", "unsure", "dependencies"],
};

/**
 * Text kept to a length in characters; what is cut ends in an ellipsis, so the page does not pass a cut sentence for a
 * whole one. Counted by character, not by UTF-16 unit, so no half of a character is left at the cut.
 */
const cut = (text: string, length: number) => {
  const characters = Array.from(text);
  return characters.length > length ? `${characters.slice(0, length - 1).join("").trimEnd()}…` : text;
};

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** Which inputs are only read, as a result holds them: only inputs that are paths, and nothing at all when there are none. */
const readFieldsOf = (pathFields: readonly string[], readFields: readonly string[]): Pick<Finding, "readFields"> => {
  const kept = [...new Set(readFields.filter((name) => pathFields.includes(name)))].sort();
  return kept.length ? { readFields: kept } : {};
};

/** What the model said about a fact, or that it does not know. */
const factOf = (value: unknown): "yes" | "no" | "unknown" => (value === "yes" || value === "no" ? value : "unknown");

/** What the model reported, kept to what the page can use: path inputs must be inputs the tool has. */
function cleaned(raw: Record<string, unknown>, params: readonly string[]): Omit<Finding, "made"> {
  const pathFields = [...new Set(strings(raw.pathFields).filter((name) => params.includes(name)))].sort();
  return {
    pathFields,
    ...readFieldsOf(pathFields, strings(raw.readFields)),
    recommend: raw.recommend === "ask" ? "ask" : "allow",
    changes: factOf(raw.changes), sendsOut: factOf(raw.sendsOut),
    summary: typeof raw.summary === "string" ? cut(raw.summary, 800) : "",
    evidence: (Array.isArray(raw.evidence) ? raw.evidence : []).flatMap((place: { file?: unknown; line?: unknown; note?: unknown }) =>
      typeof place?.file === "string" ? [{ file: place.file, line: Number(place.line) || 0, note: typeof place.note === "string" ? cut(place.note, 200) : "" }] : []).slice(0, 20),
    unsure: strings(raw.unsure).map((point) => cut(point, 300)).slice(0, 10),
    dependencies: ownDependencies([...new Set(strings(raw.dependencies))]).slice(0, 5),
  };
}

const describe = (finding: Finding) => `${finding.summary} Paths: ${finding.pathFields.join(", ") || "none"}. Only read: ${finding.readFields?.join(", ") || "none"}.`;

/** Resources of a session that has none: no extensions, skills, prompts or project files; only our system prompt. */
const resources = (): ResourceLoader => ({
  getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
  getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }), getThemes: () => ({ themes: [], diagnostics: [] }),
  getAgentsFiles: () => ({ agentsFiles: [] }), getSystemPrompt: () => toModel.investigation.system, getSystemPromptSource: () => undefined,
  getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => {}, reload: async () => {},
}) satisfies ResourceLoader;

/** A model runtime that reads no file: its one provider hands every call to the user's session. */
async function delegating(job: Job) {
  const credentials: Credentials = { read: async () => undefined, list: async () => [], modify: async (_id, fn) => fn(undefined), delete: async () => {} };
  const runtime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  const model: Model = { ...job.model, provider: PROVIDER };
  const streamSimple: Provider["streamSimple"] = (_model, context, options) => job.registry.streamSimple(job.model, context, options);
  // Pi's session calls streamSimple. stream takes options of one provider's own kind; they are passed on as they come.
  const stream = ((_model, context, options) => job.registry.stream(job.model, context, options as never)) as Provider["stream"];
  const provider: Provider = { id: PROVIDER, name: PROVIDER, auth: { apiKey: { name: PROVIDER, resolve: async () => ({ auth: {} }) } }, getModels: () => [model], stream, streamSimple };
  runtime.registerNativeProvider(provider);
  return { runtime, model };
}

export function createInvestigations(options: InvestigationsOptions) {
  // What this window knows the file holds and what it has not saved yet, as for the rules.
  const kept = createKept({ investigations: { file: options.file, version: true } });
  let closing = false;
  /** Who is told when a look starts, ends or changes: the pages that show it. */
  const watchers = new Set<() => void>();
  const changed = (message?: { text: string; type: "info" | "warning" }) => {
    options.onChange(message);
    for (const watcher of watchers) { try { watcher(); } catch { /* a page that went away */ } }
  };
  /**
   * One record for each tool, the only place that says what reads and what this window still has to ask about . In the order they started; a tool read again keeps its place. What it says and reads is for the
   * live view. `offer`: the id of the result this window still has to ask about: an id, as a tool name cannot tell
   * one result from the next. Whether that result is still undecided is the file's to say (`waiting`).
   */
  type Look = Transcript & { events: unknown[]; listeners: Set<(event?: unknown) => void>; tell(event?: unknown): void; job: Job; end(reason: LookEnd): void; done: Promise<void>; offer?: string };
  const records = new Map<string, Look>();
  const reading = () => [...records.values()].filter((look) => look.state === "reading");
  const isReading = (tool: string) => records.get(tool)?.state === "reading";
  const lookOf = (job: Job, controller: AbortController): Look => {
    const look: Look = {
      tool: job.tool, model: `${job.model.provider}/${job.model.id}`, cwd: job.roots[0]!, definitions: {}, events: [], state: "reading", fromToolSets: job.fromToolSets === true, listeners: new Set(),
      job, end: (reason) => controller.abort(reason), done: Promise.resolve(),
      subscribe(listener) { look.listeners.add(listener); return () => { look.listeners.delete(listener); }; },
      tell(event) { for (const listener of look.listeners) { try { listener(event); } catch { /* a view that went away */ } } },
    };
    return look;
  };
  /**
   * The file is what every window knows of the looks and their results: read again each time, so a result another
   * window got or decided about shows here too, with what this window could not save on top.
   */
  const normal = (item: Investigation): Investigation => ({
    ...item,
    // A look that reads in no window of this Pi: it may read in another, or its Pi closed before it could say how it
    // ended. Which, this window cannot tell; it says so, and can read the code again.
    ...(item.state === "running" && !isReading(item.tool) ? { state: "stopped" as const, reason: "unfinished" } : {}),
    // A result written before results carried their tool cannot say which tool it was made for: the entry's own
    // fields are those of its latest look, which may have been of the tool as it changed. It is never taken for the tool as it is.
    ...(item.finding && !item.finding.made ? { finding: { ...item.finding, made: { source: "", schema: "", params: [], model: item.model, at: item.ended ?? item.started, id: "" } } } : {}),
  });
  /** The file as it is now, read at once: one that cannot be read keeps what it said last. */
  const read = () => {
    let text: string | undefined;
    try { text = readFileSync(options.file, "utf8"); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") return; }
    try { kept.refresh("investigations", documentOf(text)); } catch { /* what it said last stays */ }
  };
  const listNow = (): Investigation[] => {
    read();
    const items = kept.current().view("investigations").items;
    // One entry for each tool, the first, as the file's writes treat them as one and the pages find the first
    // (a file edited by hand could hold two).
    const seen = new Set<string>();
    return (Array.isArray(items) ? items : []).filter((item): item is Investigation => typeof (item as { tool?: unknown } | null)?.tool === "string")
      .filter((item) => !seen.has(item.tool) && Boolean(seen.add(item.tool))).map(normal);
  };
  // What waits for the user. What a look left before the user decided about the tool does not; a look reading the
  // tool again, or one that ended since, is shown without the result decided about.
  const list = async (): Promise<Investigation[]> => listNow().flatMap((item) => {
    if (item.settled && !isReading(item.tool)) return [];
    if (!item.decided) return [item];
    const { finding: _decided, decided: _flag, ...left } = item;
    return [left];
  });
  /** The results this window still has to ask about, in the order of their looks. */
  const waiting = (): Investigation[] => {
    const now = listNow();
    return [...records.values()].flatMap((look) => {
      const item = look.offer ? now.find((other) => other.tool === look.tool) : undefined;
      return item && item.finding?.made?.id === look.offer && !item.decided ? [item] : [];
    });
  };
  const entry = (tool: string, item?: Investigation): DocumentWrite<"investigations">[] => [{ document: "investigations", write: { path: ["items"], entry: tool, ...(item ? { value: item } : {}) } }];

  /** A look's own entry: it holds, and is written, at once. False when it was not written. */
  const put = async (item: Investigation) => {
    const saved = kept.apply(entry(item.tool, item)).outcome === "saved";
    changed();
    return saved;
  };

  /**
   * A change the user made to `tool`'s entry, about the result `shown`: done only if this window, having read the file
   * again, still holds that result as it was shown. Not written, it holds here, for this session only.
   */
  const mine = async (tool: string, item: Investigation | undefined, shown: Finding): Promise<Outcome> => {
    if (!stillShown([{ tool, finding: shown }])) return "changed";
    const outcome = kept.apply(entry(tool, item)).outcome;
    changed();
    return outcome;
  };
  /** Whether this window, having read the file again, still holds these results as they were shown. */
  const stillShown = (items: readonly { tool: string; finding: Finding }[]): boolean => {
    const now = listNow();
    return items.every(({ tool, finding }) => JSON.stringify(now.find((other) => other.tool === tool)?.finding) === JSON.stringify(finding));
  };

  async function run(job: Job, controller: AbortController, transcript: Look): Promise<{ finding?: Omit<Finding, "made">; reason?: string }> {
    const { signal } = controller;
    const scope: ReadScope = { roots: job.roots, secret: options.kept, refused: toModel.investigation.refused };
    const root = job.roots[0]!;
    let finding: Omit<Finding, "made"> | undefined;
    const report = defineTool({
      name: "report", label: "report", description: toModel.investigation.reportTool, // A plain JSON schema, which Pi validates; typed as the SDK's schema type, which would take a dependency on typebox.
      parameters: REPORT_SCHEMA as unknown as Parameters<typeof defineTool>[0]["parameters"],
      execute: async (_id, params) => {
        finding = cleaned(params as Record<string, unknown>, job.identity.params);
        return { content: [{ type: "text" as const, text: "ok" }], details: {}, terminate: true };
      },
    }) as ToolDefinition;
    const { runtime, model } = await delegating(job);
    const tools: Record<string, ToolDefinition> = {
      read: createReadToolDefinition(root, { operations: redactedReads(readOperations(scope)) }) as ToolDefinition,
      ls: createLsToolDefinition(root, { operations: lsOperations(scope) }) as ToolDefinition,
      find: createFindToolDefinition(root, { operations: findOperations(scope) }) as ToolDefinition,
      report,
    };
    const { session } = await createAgentSession({
      cwd: root, model, thinkingLevel: job.thinking, modelRuntime: runtime, resourceLoader: resources(),
      sessionManager: SessionManager.inMemory(root), settingsManager: SettingsManager.inMemory({ retry: { enabled: false } }),
      tools: ["read", "ls", "find", "report"],
      customTools: Object.values(tools),
    });
    // What it says and reads, for the live view: the latest of each message's updates, and every read.
    transcript.definitions = tools;
    session.subscribe((event) => {
      if (!SHOWN.has(event.type)) return;
      if ((event.type === "message_start" || event.type === "message_update" || event.type === "message_end") && (event as { message?: { role?: string } }).message?.role !== "assistant") return;
      const last = transcript.events.at(-1) as { type?: string; toolCallId?: string } | undefined;
      const again = (event.type === "message_update" && last?.type === "message_update")
        || (event.type === "tool_execution_update" && last?.type === "tool_execution_update" && last.toolCallId === (event as { toolCallId?: string }).toolCallId);
      if (again) transcript.events[transcript.events.length - 1] = event; else transcript.events.push(event);
      transcript.tell(event);
    });
    // Progress is content it had not got before, from a read or a listing that worked. The same text again, or a
    // read that fails, is not. Repeating itself, it is asked to report; still repeating, it is stopped.
    const seen = new Set<string>();
    let fresh = false;
    let stale = 0;
    let nudged = false;
    session.subscribe((event) => {
      if (event.type === "tool_execution_end" && event.toolName !== "report" && !event.isError) {
        const content = (event.result as { content?: { type: string; text?: string }[] } | undefined)?.content ?? [];
        const key = `${event.toolName}\u0000${content.map((part) => part.text ?? part.type).join("")}`;
        if (!seen.has(key)) { seen.add(key); fresh = true; }
      }
      if (event.type !== "turn_end" || finding) return;
      stale = fresh ? 0 : stale + 1;
      fresh = false;
      if (stale >= STALE && !nudged) { nudged = true; void session.steer(toModel.investigation.reportNow).catch(() => undefined); }
      else if (nudged && stale >= STALE + 2) controller.abort("same-files" satisfies LookEnd);
    });
    // Everything that ends a look early does so here, with its reason, and the look ends at once even if the model's
    // request ignores being stopped: nothing it does later reaches anyone.
    let listening = () => {};
    const ended = new Promise<void>((done) => { listening = onStop(signal, () => { void session.abort().catch(() => undefined); done(); }); });
    // Only silence counts: a long look that goes on is never cut off (principles). A compaction is silent while it runs
    // and has no limit of its own, so it counts too: a look always ends, and can be tried again.
    let idle: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(idle);
      idle = setTimeout(() => controller.abort("no-response" satisfies LookEnd), options.idleMs ?? LOOK_IDLE_MINUTES * 60_000);
      idle.unref?.();
    };
    session.subscribe(alive);
    try {
      // Stopped while the session was being made: nothing is sent.
      if (signal.aborted) return { reason: String(signal.reason) };
      alive();
      const asking = (async () => {
        await session.prompt(toModel.investigation.task(job.tool, job.description, job.parameters, job.roots, job.earlier && describe(job.earlier)));
        // It ended without a report: asked once more.
        if (!finding && !signal.aborted && !failure(session)) await session.prompt(toModel.investigation.reportNow);
      })();
      asking.catch(() => undefined); // What fails once the look has ended is no longer anyone's.
      await Promise.race([asking, ended]);
      if (finding) return { finding: nudged ? { ...finding, insufficient: true } : finding };
      return { reason: signal.aborted ? String(signal.reason) : failure(session) ?? "no-result" };
    } finally {
      clearTimeout(idle);
      listening();
      session.dispose();
    }
  }

  /** The provider's own words when the last answer was an error. */
  function failure(session: { messages: readonly unknown[] }): string | undefined {
    const last = [...session.messages].reverse().find((message) => (message as { role?: string }).role === "assistant") as { stopReason?: string; errorMessage?: string } | undefined;
    return last?.stopReason === "error" ? last.errorMessage || "no-result" : undefined;
  }

  return {
    /** Every look and what came of it, as the file holds them now, with this window's own on top. */
    list,
    /** Whether this window, having read the file again, still holds these results as they were shown. */
    stillShown,
    running: () => reading().map((look) => look.tool),
    /** Tells `watcher` when a look starts, ends or changes; returns the way to stop. */
    watch(watcher: () => void): () => void { watchers.add(watcher); return () => { watchers.delete(watcher); }; },
    /** What the look of `tool` in this round said and read. */
    transcript: (tool: string): Transcript | undefined => records.get(tool),
    /** What the look of `tool` in this round ran with: what trying it again runs with too. */
    job: (tool: string): Job | undefined => records.get(tool)?.job,
    /** Every look of this round, those that ended too. */
    looks: (): readonly Transcript[] => [...records.values()],
    waiting,
    /** The user answered about these results as shown: this window does not ask about them again. A newer result of the tool stays. */
    answered(shown: readonly Investigation[]): void {
      for (const item of shown) { const look = records.get(item.tool); if (look?.offer && look.offer === item.finding?.made?.id) delete look.offer; }
      changed();
    },
    /** Pi is closing: nothing may be shown any more. */
    closing: () => closing,

    /** Starts a look in the background; a look already running for the tool is ended first. */
    start(job: Job): void {
      const earlier = records.get(job.tool);
      const replacing = earlier?.state === "reading" ? earlier : undefined;
      if (!reading().length && !waiting().length) records.clear();
      const controller = new AbortController();
      const look = lookOf(job, controller);
      // A result that waits goes on waiting while its tool is read again, unless this look's result is not to be asked about.
      const offer = records.get(job.tool)?.offer;
      if (offer && !job.fromToolSets) look.offer = offer;
      // Made at once, so that its live view can open as soon as the look is asked for.
      records.set(job.tool, look);
      /** The look has ended: told once. */
      const finished = (message?: { text: string; type: "info" | "warning" }) => {
        changed(message);
        if (!closing && !reading().length && waiting().length) options.onEnded?.();
      };
      look.done = (async () => {
        if (replacing) { replacing.end("stopped"); await replacing.done; }
        const before = listNow().find((item) => item.tool === job.tool);
        const item: Investigation = {
          tool: job.tool, ...job.identity, roots: job.roots, model: `${job.model.provider}/${job.model.id}`, thinking: job.thinking,
          state: "running", started: new Date().toISOString(), ...(before?.finding ? { finding: before.finding } : {}), ...(before?.decided ? { decided: true as const } : {}),
        };
        await put(item);
        const outcome = await run(job, controller, look).catch((error: unknown) => ({ reason: fromSystem(error) ? "files" : error instanceof Error ? error.message : String(error) } as { finding?: Omit<Finding, "made">; reason?: string }));
        const ended = new Date().toISOString();
        const stopped = outcome.reason === "stopped" || outcome.reason === "closed";
        // The look writes what is its own: how it went, and a result of its own if one came back. The result there was
        // is taken as it is now, not as it was when the look started: the user may have changed or dropped it meanwhile.
        const { finding: _asItWas, decided: _before, ...own } = item;
        const last = listNow().find((other) => other.tool === job.tool);
        const now = last?.finding;
        const made = { ...job.identity, model: item.model, at: ended, id: randomUUID() };
        const saved = outcome.finding
          ? await put({ ...own, state: "done", ended, finding: { ...outcome.finding, made } })
          : await put({ ...own, state: stopped ? "stopped" : "failed", ended, reason: outcome.reason, ...(now ? { finding: now } : {}), ...(last?.decided ? { decided: true as const } : {}) });
        const reason = text.investigation.why(outcome.reason);
        const message = outcome.finding ? (saved ? { text: text.investigation.finished(job.tool, outcome.finding.recommend), type: "info" as const } : { text: text.investigation.notKept(job.tool), type: "warning" as const })
          : stopped ? undefined : { text: text.investigation.failed(job.tool, reason), type: "warning" as const };
        // The live view says how it ended, in the words the user is told; a failure there needs no way back to it, the
        // view offers to try again.
        const failed = !outcome.finding && !stopped;
        look.state = outcome.finding ? "done" : stopped ? "stopped" : "failed";
        look.ended = failed ? text.investigation.failedHere(job.tool, reason) : outcome.finding ? (saved ? text.investigation.finishedHere(job.tool, outcome.finding.recommend) : text.investigation.notKept(job.tool)) : text.investigation.watchStopped(job.tool);
        // A look replaced meanwhile has no record left, so what it found is never asked about.
        if (outcome.finding && !job.fromToolSets) look.offer = made.id;
        // Someone watching reads how it ended in the view: the same line is not sent again as a notice.
        const watched = look.listeners.size > 0;
        look.tell();
        // Nothing more will come: a view that Pi put something else in front of, and so never closed, is let go
        //.
        look.listeners.clear();
        finished(watched ? undefined : message);
      })().catch(() => {
        // It says how it ended whatever went wrong after the model answered: no count shows it as reading for good.
        if (look.state === "reading") { look.state = "failed"; look.ended = text.investigation.failedHere(job.tool, text.investigation.why(undefined)); look.tell(); look.listeners.clear(); }
        finished();
      });
    },
    stop(tool: string): void { if (isReading(tool)) records.get(tool)!.end("stopped"); },
    /**
     * Which inputs are paths and which of those are only read, as the user changed them before accepting. Like `remove`, it carries the result it is
     * about as it was shown: when it reads otherwise by then, nothing is changed.
     */
    async edit(tool: string, shown: Finding, pathFields: string[], readFields: readonly string[]): Promise<Outcome> {
      const item = (await list()).find((other) => other.tool === tool);
      if (!item?.finding) return "changed";
      const params = item.finding.made.params;
      const kept = [...pathFields].filter((name) => params.includes(name)).sort();
      const { readFields: _before, ...finding } = item.finding;
      return mine(tool, { ...item, finding: { ...finding, pathFields: kept, ...readFieldsOf(kept, readFields) } }, shown);
    },
    /** Every result kept, also those already accepted: what the tool sets' page shows. */
    all: async (): Promise<Investigation[]> => listNow(),
    /** Accepted: it no longer waits for the user, and stays. Only the result shown. */
    async accepted(tool: string, shown: Finding): Promise<Outcome> {
      const item = listNow().find((other) => other.tool === tool);
      if (!item) return "changed";
      return mine(tool, { ...item, decided: true, settled: true }, shown);
    },
    /** Whether the file, read again, still holds these tools' entries as a page showed them (`all()`), none as none. */
    asShown: (items: readonly { tool: string; shown?: Investigation }[]): boolean => {
      const now = listNow();
      return items.every(({ tool, shown }) => JSON.stringify(now.find((other) => other.tool === tool)) === JSON.stringify(shown));
    },
    /**
     * The user saved a rule for these tools by hand: what their looks left waits no more, as an accepted result. The
     * entry is taken as the file has it, so a look another window reads keeps its state; a page checks `asShown` first.
     */
    decidedByHand(tools: readonly string[]): void {
      read();
      const items = kept.current().view("investigations").items;
      const writes = [...new Set(tools)].flatMap((tool) => {
        const item = (Array.isArray(items) ? items : []).find((other): other is Investigation => (other as { tool?: unknown } | null)?.tool === tool);
        return item && !item.settled ? entry(tool, { ...item, ...(item.finding ? { decided: true as const } : {}), settled: true }) : [];
      });
      if (!writes.length) return;
      kept.apply(writes);
      changed();
    },
    /** Accepted or not wanted: the result shown goes, and only that one. A look reading the tool again goes on, without it. */
    async remove(tool: string, shown: Finding): Promise<Outcome> {
      const item = (await list()).find((other) => other.tool === tool);
      if (!item) return "changed";
      const { finding: _gone, ...left } = item;
      return mine(tool, isReading(tool) ? left : undefined, shown);
    },
    /** Resolves when no look is running. */
    async settled(): Promise<void> { while (reading().length) await Promise.all(reading().map((look) => look.done)); },
    /** Pi closes: every look stops, and is kept as stopped. */
    async shutdown(): Promise<void> {
      closing = true;
      for (const look of reading()) look.end("closed");
      await this.settled();
    },
  };
}

export type Investigations = ReturnType<typeof createInvestigations>;
export type { Outcome } from "../../src/investigation/store.ts";
