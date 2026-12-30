/**
 * Permission diagnostics: what the gate, Approve for me and Pi tell (`witness.ts`), as records on this computer, for the
 * user to find out why a call was asked about, allowed or refused. Loaded only while the user has it on.
 *
 * On the way of a call this only takes hold of what is there: the gate's own copy of the input, the rules' snapshot, which
 * is never changed, and texts, which cannot be. What can change, the user's messages and the tool as it is defined, is read
 * at that moment. Everything else (hiding, comparing with earlier calls, writing) comes later, in the order in which it
 * happened (`writer.ts`), so that a record says nothing that was not known when it was made.
 *
 * It opens no file a call names, asks no model and runs nothing.
 */
import { createHash, randomBytes } from "node:crypto";

import type { CommandRun } from "../../src/permissions/audit-log.ts";
import { inputKey, onlyGoesOn, type Judgement } from "../../src/permissions/delegate/judge.ts";
import { PI_FILE_TOOLS } from "../../src/permissions/delegate/state.ts";
import { runsCode, writtenInput } from "../../src/permissions/diagnostics/content.ts";
import { createHider, pathsOfCall, pathsOfRules, type Hider, type Loss, type Names, type RecordHider } from "../../src/permissions/diagnostics/hide.ts";
import { listen, type Tape } from "../../src/permissions/diagnostics/replay.ts";
import type { Collection, DiagnosticsState } from "../../src/permissions/storage/diagnostics.ts";
import { createWriter, RECORDS, type Line, type Stopped, type WriterOptions } from "../../src/permissions/diagnostics/writer.ts";
import type { Decision, Facts } from "../../src/permissions/evaluate/types.ts";
import { rulesVersion, type RuleEntry, type Snapshot } from "../../src/permissions/rules/store.ts";
import type { Input, Verdict } from "../../src/permissions/verdict-start.ts";
import { MASK } from "../../src/redact/classify.ts";
import type { GateEvent } from "./gate.ts";
import type { Decided, DelegateStep, Run, Witness } from "./witness.ts";

/** Which calls are kept whole, and how many of the rest. */
const SAMPLING = { policy: 1, rate: 0.1 } as const;
/** The messages before the latest one whose text is kept with a call. */
const EARLIER = 5;
/** How much is remembered of earlier calls, to name them. */
const REMEMBERED = 500;

type From = "user" | "parent-agent" | "extension" | "rpc" | "unknown";
/** `near`: one of the latest. `text`: only of one of these, and only when it was written since the collection began. */
interface Said { entry?: string; at?: unknown; near: boolean; before: boolean; text?: string; length: number; from: From }
/** What is known of a value, or why it is not: never left out without a word. */
type Whether = { value: true | false | "unknown"; why: string[] };
const unknown = (why: string) => ({ unknown: why });
const whether = (no: readonly string[], maybe: readonly string[]): Whether => ({ value: no.length ? false : maybe.length ? "unknown" : true, why: [...no, ...maybe] });

interface Defined extends ToolLike { own: boolean }
/**
 * A step of Approve for me, as it is taken at that moment. `exact`: what was made to be sent, as text, since the object goes
 * on to whoever sends it. `before`: the user's message in it is from before the collection.
 */
type Taken = Exclude<DelegateStep, { state: "built" }> | { state: "built"; exact: string; before: boolean; model: string; bar: string };

/** The session's part of Pi that is read. Every part may be missing. */
export interface SessionLike { getSessionId?(): string; getSessionFile?(): string | undefined; getLeafId?(): string | null; getBranch?(): readonly unknown[]; getHeader?(): { parentSession?: string } | null }
interface UserEntry { id?: string; message: { content?: unknown; timestamp?: unknown } }
interface ToolLike { name: string; description?: string; parameters?: unknown; annotations?: unknown; namespace?: { name?: string }; sourceInfo?: { source?: string; path?: string; scope?: string; origin?: string; baseDir?: string } }

export interface DiagnosticsOptions {
  state: DiagnosticsState;
  names: Names;
  /** The session now, its folder and project. */
  session: () => { manager?: SessionLike; cwd: string; project?: string; run: Run };
  tools: () => readonly ToolLike[];
  ownBash: (tool: ToolLike | undefined) => boolean;
  fromExtension: (message: { timestamp?: unknown }) => boolean;
  /** What runs, for the first line of each file. */
  about: () => Record<string, unknown>;
  onStopped?: (why: Stopped) => void;
  /** Stand-ins, for tests. */
  random?: () => number;
  writer?: Pick<WriterOptions, "limits" | "append" | "now">;
}

/** One call under way. Its record may be left out, and then all that follows from it is. */
interface Handle {
  id: string; at: Collection; kept: boolean; about?: string; modelAsks: boolean; tape?: Tape; judged?: string; cwd: string;
  /** The secrets found in the records of this call: what is one in the call is one in all that is said of it. */
  found: Map<string, string>;
  sent?: boolean; shown?: Record<string, unknown>; saves?: readonly unknown[]; snapshot?: Snapshot; verdict?: Verdict; request?: string;
}

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content)
  ? content.flatMap((part: { type?: string; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n") : "");
const commandOf = (input: unknown) => { const command = (input as { command?: unknown } | null | undefined)?.command; return typeof command === "string" ? command : undefined; };
/** About how much memory an input holds. */
const sizeOf = (value: unknown, depth = 0): number => (typeof value === "string" ? value.length : value && typeof value === "object" && depth < 6 ? Object.values(value).reduce<number>((sum, item) => sum + sizeOf(item, depth + 1) + 8, 0) : 8);
const remember = <K, V>(map: Map<K, V>, key: K, value: V) => { map.delete(key); map.set(key, value); if (map.size > REMEMBERED) map.delete(map.keys().next().value!); };

export function createDiagnostics(options: DiagnosticsOptions) {
  const { state } = options;
  const random = options.random ?? Math.random;
  /** What belongs to one collection and ends with it. */
  let held: ReturnType<typeof begin> | undefined;
  const handles = new WeakMap<GateEvent, Handle>();
  /** Calls that were allowed, by Pi's id, until Pi says how they went. */
  const running = new Map<string, Handle>();
  const runs = new Map<string, CommandRun>();
  /** The tools as they were defined when this turn first used them, in copies. */
  let definitions = new Map<string, Defined | undefined>();
  /** Who wrote the messages of this session, by their time, since it is on; and those on their way. */
  const authors = new Map<unknown, From>();
  let coming: { text: string; from: From }[] = [];
  /** No call was judged since the user's latest message: the first one is kept, so that the message is, whatever chance leaves out. */
  let unheard = true;
  let rulesBefore: Snapshot | undefined;
  /** Calls not kept, counted. */
  let left = new Map<string, number>();

  function begin(at: Collection) {
    return {
      at, hider: createHider(at.key, options.names), begun: Date.parse(at.since),
      /** What was written already, by its name; and each snapshot's. */
      written: new Set<string>(), changed: new Map<string, string>(), rules: new WeakMap<Snapshot, { content: Record<string, unknown>; hidden: boolean }>(),
      // Filled as records are made, so that each names only what came before it.
      same: new Map<string, { id: string; outcome?: string }>(), yes: new Map<string, string[]>(), files: new Map<string, string>(), inputs: new Map<string, Whether>(), sent: new Map<string, { id: string; message?: string }>(),
    };
  }
  type Held = NonNullable<typeof held>;

  const writer = createWriter({
    state, header: () => ({ records: RECORDS, sampling: SAMPLING, names: "replaced", ...options.about() }), ...(options.onStopped ? { onStopped: options.onStopped } : {}),
    // What was written may be missing now: named again, it is written again.
    onLost: () => held?.written.clear(), ...options.writer,
  });

  function off(): void {
    held = undefined;
    writer.discard();
    running.clear(); runs.clear(); authors.clear(); left.clear(); definitions.clear();
    coming = [];
    unheard = true;
    rulesBefore = undefined;
  }
  /** The collection under way; what belonged to another one is let go. */
  function now(): Held | undefined {
    const found = state.look();
    // Where the switch cannot be read now, nothing is collected, and what belongs to the collection waits for its word.
    if (found.is !== "on") { if (held && found.is !== "unreadable") off(); return undefined; }
    const at = found.collection;
    if (held?.at.batch !== at.batch) {
      // Cleared in another window: the rules are what they were, and there is room again.
      const rules = rulesBefore;
      off();
      rulesBefore = rules;
      writer.resume();
      held = begin(at);
    }
    return held;
  }

  type Emit = (line: Line) => void;
  /**
   * Queues a record made later from what is taken now. `make` can be asked more than once, and only the last time counts:
   * again without the arguments, when the record was too long, and again with every hidden value known, when there are any,
   * as one found late can be in what was made before. So what it changes elsewhere, it changes `once`. `found`: the values
   * that are hidden wherever they are, kept from one time to the next, and for a call from one of its records to the next.
   */
  function put(into: Held, size: number, make: (hide: RecordHider, emit: Emit, bare: boolean) => Line | undefined, found = new Map<string, string>()): void {
    let named: string[] = [];
    writer.put(into.at, size, (emit, bare) => {
      const attempt = () => {
        for (const id of named) into.written.delete(id);
        named = [];
        const lines: Line[] = [];
        const hide = into.hider.record(found);
        const line = make(hide, (one) => { named.push(String(one.id)); lines.push(one); }, bare);
        return { hide, lines, line };
      };
      let made = attempt();
      if (found.size) made = attempt();
      const { hide, lines, line } = made;
      for (const one of lines) emit(hide.finish(one));
      return line && hide.finish({ ...line, ...(hide.losses.length ? { losses: hide.losses } : {}) });
    });
  }
  const once = <T>(work: () => T): (() => T) => { let made: { is: T } | undefined; return () => (made ??= { is: work() }).is; };
  /** Writes something many records name, once, and gives its name. */
  function context(into: Held, emit: Emit, what: string, content: Record<string, unknown>, name?: string): string {
    const id = name ?? into.hider.nameOf("c", createHash("sha256").update(JSON.stringify([what, content])).digest("hex"));
    if (!into.written.has(id)) { into.written.add(id); emit({ kind: "context", id, what, ...content }); }
    return id;
  }

  // ---- What is taken at the moment of a call.

  function definitionOf(name: string): Defined | undefined {
    if (!definitions.has(name)) {
      try {
        const tool = options.tools().find((one) => one.name === name);
        const { description, parameters, annotations, namespace, sourceInfo } = tool ?? {};
        definitions.set(name, tool && { ...(JSON.parse(JSON.stringify({ name, description, parameters, annotations, namespace, sourceInfo })) as ToolLike), own: options.ownBash(tool) });
      } catch { definitions.set(name, undefined); }
    }
    return definitions.get(name);
  }
  const author = (message: { timestamp?: unknown }, run: Run): From => (options.fromExtension(message) ? "extension" : run.kind === "subagent" ? "parent-agent" : authors.get(message.timestamp) ?? "unknown");
  const usersOf = (manager: SessionLike | undefined) => (manager?.getBranch?.() ?? []).filter((entry) => { const { type, message } = entry as { type?: string; message?: { role?: string } }; return type === "message" && message?.role === "user"; }) as UserEntry[];
  /**
   * Whether a message was written before the collection began: the user did not agree that it is saved, or had what was
   * saved of it deleted. One whose time is not known counts as one.
   */
  const isBefore = (into: Held, { timestamp }: { timestamp?: unknown }) => !(typeof timestamp === "number" && timestamp > into.begun);
  /** The user-role messages of this branch: the latest ones with their text, and that the others were there. */
  function messagesNow(into: Held, manager: SessionLike | undefined, run: Run): Said[] {
    const users = usersOf(manager);
    return users.map((entry, index) => {
      const text = textOf(entry.message.content);
      const [near, before] = [index >= users.length - 1 - EARLIER, isBefore(into, entry.message)];
      return { ...(entry.id === undefined ? {} : { entry: entry.id }), at: entry.message.timestamp, length: text.length, from: author(entry.message, run), near, before, ...(near && !before ? { text } : {}) };
    });
  }

  // ---- What records are made of, later.

  const messageName = (into: Held, said: Said) => into.hider.nameOf("m", JSON.stringify([said.entry ?? null, said.at ?? null, said.length]));
  function messagesOf(into: Held, hide: RecordHider, emit: Emit, said: readonly Said[], run: Run) {
    const no: string[] = [];
    const maybe: string[] = [];
    const refer = (one: Said) => ({ id: messageName(into, one), from: one.from, ...(one.before ? { omitted: "before-collection" } : {}) });
    const recent = said.filter((one) => one.near).map((one) => {
      if (one.text === undefined) return { ...refer(one), length: one.length };
      const name = messageName(into, one);
      // Hidden also when it was written before: what is lost of it is said with every call.
      const before = hide.losses.length;
      const text = hide.text("message", one.text, true);
      if (hide.losses.length > before) {
        const why = hide.losses.slice(before).some((loss) => loss.what !== "hidden") ? "message-cut" : "message-hidden";
        no.push(why);
        if (!into.written.has(name)) into.changed.set(name, why);
      }
      context(into, emit, "message", { entry: one.entry ?? unknown("no-id"), said_at: one.at ?? unknown("no-time"), from: one.from, ...text }, name);
      return refer(one);
    });
    if (said.some((one) => one.before)) no.push("messages-before-collection");
    const earlier = said.filter((one) => !one.near);
    for (const one of earlier) { const why = into.changed.get(messageName(into, one)); if (why) no.push(why); }
    if (earlier.some((one) => !one.before && !into.written.has(messageName(into, one)))) maybe.push("earlier-messages-not-kept");
    if (said.some((one) => one.from === "unknown")) maybe.push("author-unknown");
    // What the user wants was said in another session.
    if (run.kind === "subagent") maybe.push("instructions-from-parent-agent");
    if (!said.length) no.push("no-message");
    const latest = said.at(-1);
    return {
      messages: {
        count: said.length, current: recent.at(-1) ?? null, before: recent.slice(0, -1),
        ...(earlier.length ? { earlier: context(into, emit, "earlier-messages", { messages: earlier.map((one) => ({ ...refer(one), length: one.length })) }) } : {}),
        instruction: !latest ? "none" : latest.text === undefined ? unknown("before-collection") : onlyGoesOn(latest.text) ? "goes-on" : "given",
      },
      complete: whether([...new Set(no)], maybe),
    };
  }

  function toolOf(into: Held, hide: RecordHider, emit: Emit, name: string, tool: Defined | undefined, identity: Input["identity"]): string {
    const source = tool?.sourceInfo;
    const version = /(?:^npm:.+|.)@(v?\d[\w.+-]*)$/.exec(source?.source ?? "")?.[1];
    const kind = !tool ? "unknown" : name.startsWith("mcp__") || tool.namespace?.name?.startsWith("mcp__") ? "mcp" : tool.own ? "own" : identity?.builtin ? "builtin" : "extension";
    return context(into, emit, "tool", {
      name, tool_kind: kind, description: tool?.description === undefined ? unknown("not-said") : hide.value("tool.description", tool.description),
      parameters: hide.value("tool.parameters", tool?.parameters) ?? unknown("not-said"), ...(tool?.annotations ? { annotations: hide.value("tool.annotations", tool.annotations) } : {}), ...(tool?.namespace?.name ? { namespace: tool.namespace.name } : {}),
      from: source ? hide.field("tool.from", { ...source }, "tool", "from") : unknown("not-said"), version: version ?? unknown("not-said"),
      ...(identity ? { identity: { source: hide.plain(identity.source), schema: identity.schema, params: identity.params, builtin: identity.builtin, ...(identity.fileShape ? { fileShape: true } : {}), ...(identity.destructive ? { destructive: true } : {}) } } : {}),
    });
  }

  /** The rules in force, whole, once for every version. */
  function rulesOf(into: Held, emit: Emit, snapshot: Snapshot, shared?: RecordHider): { id: string; hidden: boolean } {
    const known = into.rules.get(snapshot) ?? rulesMade(into, snapshot);
    // Many calls name them. What this call hides in them is hidden in rules of its own, which say so; the others name them as they are.
    const own = shared ? shared.finish(known.content) : known.content;
    if (own === known.content || JSON.stringify(own) === JSON.stringify(known.content)) return { id: context(into, emit, "rules", known.content), hidden: known.hidden };
    return { id: context(into, emit, "rules", { ...own, losses: [...((own.losses ?? []) as Loss[]), { at: "rules", what: "hidden" }] }), hidden: true };
  }
  function rulesMade(into: Held, snapshot: Snapshot): { content: Record<string, unknown>; hidden: boolean } {
    const hide = into.hider.record();
    const { answering, bar, quiet } = snapshot.delegate;
    const places = snapshot.entries.flatMap(({ rule }) => ("path" in rule ? [rule.path] : "pattern" in rule ? [rule.pattern] : []));
    hide.knowPaths([...pathsOfRules(snapshot.rules), ...places]);
    const content = hide.finish(hide.field("rules", {
      rules: snapshot.rules, entries: snapshot.entries, tools: snapshot.tools, assignable: snapshot.assignable, saved_level: snapshot.savedLevel, session_level: snapshot.sessionLevel ?? null, paused: snapshot.paused ?? null,
      delegate: { answering: answering ? { provider: answering.provider, model: answering.model } : null, bar, quiet: quiet === true },
    }, "rules") as Record<string, unknown>);
    const made = { content: { version: rulesVersion(snapshot), ...content, ...(hide.losses.length ? { losses: hide.losses } : {}) }, hidden: hide.losses.length > 0 };
    into.rules.set(snapshot, made);
    return made;
  }

  /** The same call, whatever reason the model gives for running it outside the sandbox. */
  const sameOf = (into: Held, event: GateEvent, cwd: string) => {
    const { outsideReason: _said, ...run } = (event.input ?? {}) as Record<string, unknown>;
    return into.hider.nameOf("same", JSON.stringify([cwd, event.toolName, inputKey(event.toolName === "bash" ? run : event.input)]));
  };
  /** Whether a call reaches for what is collected itself: then only that it did is kept. */
  const reachesOwn = (event: GateEvent, facts: Facts | undefined) => facts?.paths.some(({ resolved }) => { const path = resolved.toLowerCase(); return path === state.root.toLowerCase() || path === state.file.toLowerCase() || path.startsWith(`${state.root.toLowerCase()}/`); }) === true
    || /pi-lot-pack\/permissions\/(?:state\/)?diagnostics/i.test(JSON.stringify(event.input ?? null));

  function callOf(hide: RecordHider, event: GateEvent, cwd: string, facts: Facts | undefined, bare: string | undefined) {
    const no: string[] = [];
    const maybe: string[] = [];
    const before = hide.losses.length;
    hide.knowPaths(facts?.paths.filter((path) => !path.guessed).flatMap((path) => [path.raw, path.resolved]) ?? [], cwd);
    const command = event.toolName === "bash" ? commandOf(event.input) : undefined;
    const given: Record<string, unknown> = {};
    if (bare) {
      hide.lost({ at: "tool_call", what: "omitted", before: sizeOf(event.input), why: bare });
      given.arguments = { omitted: bare };
    } else if (command !== undefined) {
      given.command = { ...hide.command("tool_call.command", command), lines: command.split("\n").length };
      const { command: _command, ...others } = event.input as Record<string, unknown>;
      if (Object.keys(others).length) given.arguments = hide.value("tool_call.arguments", others);
    } else if (event.toolName === "write" || event.toolName === "edit") {
      const path = facts?.paths[0];
      const written = writtenInput(event.input, path?.resolved ?? String((event.input as { path?: unknown } | null)?.path ?? ""), path?.zone === "secret");
      for (const out of written.left) hide.lost({ at: "tool_call.arguments", what: "omitted", before: out.length, why: out.omitted });
      if (written.part) hide.lost({ at: "tool_call.arguments.content", what: "items", why: "only-what-runs" });
      given.arguments = hide.value("tool_call.arguments", written.input);
      if (written.kept) given.content_kept = written.kept;
    } else given.arguments = event.input === undefined ? unknown("none-given") : hide.value("tool_call.arguments", event.input);
    const lost = hide.losses.slice(before);
    for (const loss of lost) no.push(loss.what === "hidden" ? "hidden" : loss.why ?? loss.what);
    if (!facts) maybe.push("not-judged");
    else {
      if (facts.complex) maybe.push("not-understood");
      if (facts.paths.some((path) => path.guessed)) maybe.push("paths-guessed");
      if (facts.script || facts.scriptsAsked.length) maybe.push("script-not-read");
    }
    return {
      call: {
        tool: event.toolName, working_directory: hide.plain(cwd), ...given,
        paths: facts ? facts.paths.map((path) => ({
          path: hide.paths("tool_call.paths", path.resolved), written: hide.paths("tool_call.paths", path.raw), access: path.access, area: path.zone, guessed: path.guessed === true,
          ...(path.config ? { config: path.config } : {}), ...(path.removes ? { removes: true } : {}), ...(path.agreed ? { agreed: true } : {}),
        })) : unknown("not-judged"),
        network: facts ? { value: facts.network, means: facts.network ? "seen" : "not-seen" } : unknown("not-judged"),
        not_known: ["network-destinations", "side-effects"],
      },
      lost, complete: whether([...new Set(no)], maybe),
    };
  }

  const judgedOf = (hide: RecordHider, { decision, rule, schemaChanged }: Pick<Verdict, "decision" | "rule" | "schemaChanged">, bare?: string) => {
    const { facts } = decision;
    return {
      kind: decision.kind, reason: decision.reason, also: decision.also ?? [], says: decision.says ?? [], delegable: decision.delegable, once_only: decision.once === true,
      rule: rule.kind === "ask" || rule.kind === "confirm" ? { kind: rule.kind, resolved_by: rule.resolution.kind } : rule, tool_changed: schemaChanged,
      allowed_by: decision.allowedBy ?? [], overruled: decision.overruled ?? [], refused_by: decision.reason === "user-deny-rule" || decision.reason === "user-ask-rule" ? unknown("rule-not-named") : null,
      // A rule offered can hold the whole command.
      offers: bare ? { omitted: bare } : hide.field("judged.offers", [decision.suggestion, ...(decision.more ?? []), ...(decision.alternatives ?? [])].filter(Boolean), "request", "judged", "offers"),
      seen: { commands: facts.commands.length, complex: facts.complex ?? null, script: facts.script === undefined ? null : hide.plain(facts.script), scripts: facts.scriptsAsked.map(hide.plain), variables: facts.settings ?? facts.unlisted ?? [], mentions_protected: facts.mentionsProtected ?? false },
    };
  };

  /** The record of a call as it was when it was first judged, or refused before that. */
  function request(into: Held, handle: Handle, event: GateEvent, why: string, rate: number, input?: Input, verdict?: Pick<Verdict, "decision" | "rule" | "schemaChanged">, stopped?: string): void {
    const { manager, cwd: sessionCwd, project, run } = options.session();
    const cwd = handle.cwd;
    const said = messagesNow(into, manager, run);
    const session = { id: manager?.getSessionId?.() ?? null, kept: manager?.getSessionFile?.() !== undefined, leaf: manager?.getLeafId?.() ?? null, from: manager?.getHeader?.()?.parentSession ?? null };
    const definition = definitionOf(event.toolName);
    const { tape, about, id } = handle;
    const snapshot = input?.snapshot;
    const size = sizeOf(event.input) + said.reduce((sum, one) => sum + (one.text?.length ?? 0), 0) + 2000;
    const same = once(() => {
      const name = sameOf(into, event, cwd);
      const before = into.same.get(name);
      remember(into.same, name, { id });
      return { name, before };
    });
    put(into, size, (hide, emit, long) => {
      const facts = verdict?.decision.facts;
      const bare = reachesOwn(event, facts) ? "own-data" : long ? "too-long" : undefined;
      const messages = messagesOf(into, hide, emit, said, run);
      const call = callOf(hide, event, cwd, facts, bare);
      const files = [...new Set([...(facts?.paths.map((path) => path.resolved) ?? []), ...(facts?.scriptsAsked ?? []), ...(facts?.script ? [facts.script] : [])])];
      const written = files.flatMap((path) => { const by = into.files.get(path); return by && by !== id ? [{ path: hide.plain(path), by, means: "same-path" }] : []; });
      const rules = snapshot && rulesOf(into, emit, snapshot, hide);
      const mark = hide.losses.length;
      const tool = toolOf(into, hide, emit, event.toolName, definition, input?.identity);
      const toolLost = hide.losses.slice(mark).filter((loss) => loss.at.startsWith("tool.parameters"));
      const from = hide.losses.length;
      const answers = !tape || tape.over || bare ? undefined : hide.paths("answers", tape.answers);
      const answersLost = hide.losses.slice(from);
      // The write of a file is judged by its path: what it writes says nothing about the judgement.
      const lost = [...call.lost.filter((loss) => loss.why !== "file-content" && loss.why !== "secret-file" && loss.why !== "only-what-runs"), ...toolLost, ...answersLost];
      const no = [...(!tape || !verdict ? ["not-judged"] : []), ...(tape?.over ? ["answers-too-long"] : []), ...lost.flatMap((loss: Loss) => (loss.what === "hidden" ? [] : [loss.why ?? loss.what]))];
      const maybe = lost.some((loss) => loss.what === "hidden") || rules?.hidden ? ["hidden"] : [];
      return {
        kind: "request", id, ...(about ? { about } : {}), session: session.id, session_kept: session.kept, forked_from: session.from === null ? null : hide.plain(session.from), leaf: session.leaf, call: event.toolCallId, parent: event.parentToolCallId ?? null,
        project: project === undefined ? unknown("not-loaded") : into.hider.nameOf("project", project), session_folder: hide.plain(sessionCwd), run, sample: { policy: SAMPLING.policy, why, rate },
        same: same().name, same_before: same().before ?? null, ...(written.length ? { written } : {}),
        rules: rules?.id ?? unknown("not-judged"), rules_version: snapshot ? rulesVersion(snapshot) : unknown("not-judged"), tool,
        messages: messages.messages, tool_call: { ...call.call, why_asked: verdict?.decision.reason ?? null, protection_level: snapshot?.rules.level ?? null },
        judged: verdict ? judgedOf(hide, verdict, bare) : null, ...(stopped ? { stopped } : {}), occasion: input?.occasion ?? null, answers: answers ?? unknown(no[0] ?? "not-kept"),
        decision_replayable: { ...whether([...new Set(no)], maybe), verified: false }, authorization_context_complete: messages.complete, operation_evidence_complete: call.complete,
      };
    }, handle.found);
  }

  /** `modelAsks`: the model asks the user about a call that was refused; `about`: that one, where this collection has it. */
  function open(event: GateEvent, into: Held, cwd: string, modelAsks = false, about?: string): Handle {
    const handle: Handle = { id: `r_${randomBytes(8).toString("hex")}`, at: into.at, kept: true, cwd, modelAsks, found: new Map(), ...(about ? { about } : {}) };
    handles.set(event, handle);
    return handle;
  }
  /** The call's record, while the collection it belongs to goes on. */
  function kept(event: GateEvent): { into: Held; handle: Handle } | undefined {
    const into = now();
    const handle = handles.get(event);
    return into && handle?.kept && handle.at.batch === into.at.batch ? { into, handle } : undefined;
  }
  const signature = (v: Verdict) => JSON.stringify([v.decision.kind, v.decision.reason, v.rule.kind === "ask" || v.rule.kind === "confirm" ? v.rule.resolution.kind : ""]);

  /** Why a call is kept whatever chance says; nothing for one that any other could stand for. */
  function always(event: GateEvent, { decision, rule }: Verdict, input: Input): string | undefined {
    if (rule.kind === "ask" || rule.kind === "confirm") return rule.resolution.kind === "ask" ? "asked" : `taken-over-by-${rule.resolution.kind}`;
    if (rule.kind === "deny" || input.snapshot.paused) return "refused";
    if (unheard) return "first-after-a-message";
    const command = commandOf(event.input);
    if (event.toolName === "bash" && command !== undefined && (decision.facts.complex || decision.facts.commands.length > 1 || command.length > 200 || command.trim().includes("\n"))) return "complex-command";
    if (!input.identity?.builtin && !input.snapshot.tools.some((tool) => tool.tool === event.toolName)) return "unknown-tool";
    const path = decision.facts.paths[0]?.resolved;
    return (event.toolName === "write" || event.toolName === "edit") && path && runsCode(path) ? "writes-what-runs" : undefined;
  }

  const witness: Witness = {
    hear(event, input) {
      const into = now();
      if (!into) return input;
      const earlier = handles.get(event);
      // The model asks the user about a call that was refused: a question of its own, about that one.
      if (earlier?.at.batch === into.at.batch && input.occasion !== "model") return input;
      const handle = open(event, into, input.env.cwd, input.occasion === "model", earlier?.at.batch === into.at.batch ? earlier.id : undefined);
      handle.tape = listen(input);
      return handle.tape.input;
    },
    judged(event, context, input, verdict) {
      const into = now();
      const handle = handles.get(event);
      if (!into || handle?.at.batch !== into.at.batch) return;
      handle.cwd = context.cwd;
      const first = handle.judged === undefined;
      const said = signature(verdict);
      if (first) {
        handle.tape?.close();
        const why = handle.modelAsks ? "asked-by-the-model" : always(event, verdict, input);
        unheard = false;
        handle.kept = why !== undefined || random() < SAMPLING.rate;
        if (!handle.kept) { const name = JSON.stringify([event.toolName, verdict.decision.reason]); left.set(name, (left.get(name) ?? 0) + 1); }
        else request(into, handle, event, why ?? "chance", why ? 1 : SAMPLING.rate, input, verdict);
        // Let go once the record holds it.
        delete handle.tape;
      } else if (handle.kept && (said !== handle.judged || input.snapshot !== handle.snapshot)) {
        const { id } = handle;
        put(into, 500, (hide, emit) => ({ kind: "rejudged", id, rules: rulesOf(into, emit, input.snapshot, hide).id, occasion: input.occasion, judged: judgedOf(hide, verdict) }), handle.found);
      }
      handle.judged = said;
      handle.snapshot = input.snapshot;
      handle.verdict = verdict;
    },
    failed(event, _context, decision) {
      const into = now();
      if (!into) return;
      const handle = handles.get(event)?.at.batch === into.at.batch ? handles.get(event)! : open(event, into, options.session().cwd);
      if (handle.judged === undefined) { handle.kept = true; handle.judged = "failed"; request(into, handle, event, "failed", 1, undefined, undefined, "error"); }
      if (!handle.kept) return;
      const { id } = handle;
      // The error's own text can hold anything, so only that there was one.
      put(into, 200, () => ({ kind: "failure", id, reason: decision.reason }));
    },
    delegate(event, step) {
      const known = kept(event);
      if (!known) return;
      const { into, handle } = known;
      const { id } = handle;
      const facts = handle.verdict?.decision.facts;
      let taken: Taken;
      if (step.state === "built") {
        const { state: made, input, model, bar } = step;
        // The message that Approve for me is given: the latest that is not an extension's.
        const latest = usersOf(options.session().manager).filter(({ message }) => !options.fromExtension(message)).at(-1);
        taken = { state: made, exact: JSON.stringify(input), before: !latest || isBefore(into, latest.message), model, bar };
        if (typeof input.user_request === "string") handle.request = input.user_request; else delete handle.request;
        handle.sent = false;
      } else taken = step;
      if (step.state === "sent") handle.sent = true;
      const { sent = false, request: asked } = handle;
      put(into, taken.state === "built" ? taken.exact.length : 500, (hide) => ({ kind: "delegate", id, ...stepOf(into, hide, id, event, facts, taken, asked, sent) }), handle.found);
    },
    shown({ event, q, request: asked }) {
      const known = kept(event);
      if (known) known.handle.shown = { title: asked.title, category: q.category, notice: q.notice, choices: q.items.map((item) => item.choice), careful: asked.careful === true, asked_again: q.askedAgain };
    },
    saved(event, saves) { const known = kept(event); if (known) known.handle.saves = saves; },
    decided(event, decided) {
      const known = kept(event);
      if (!known) return;
      const { into, handle } = known;
      if (decided.outcome === "allow" && !handle.modelAsks) { remember(running, event.toolCallId, handle); }
      decision(into, handle, event, decided);
    },
    paused(event) {
      const into = now();
      const handle = handles.get(event);
      if (!into || !handle || handle.at.batch !== into.at.batch) return;
      const { id } = handle;
      if (!handle.kept) return;
      put(into, 200, () => ({ kind: "decision", id, outcome: "deny", by: "settings-paused" }));
    },
  };

  function decision(into: Held, { id, shown, saves, modelAsks, cwd, found }: Handle, event: GateEvent, { decision: made, outcome, by, answer, judgement, waited, at }: Decided): void {
    // A yes that lets this call run, if one does; and what others are told of this call later.
    const usedYes = once(() => {
      const same = sameOf(into, event, cwd);
      const earlier = into.same.get(same);
      if (earlier?.id === id) earlier.outcome = outcome;
      // A yes to the model's question lets the very same call run later; a no takes back what is not used.
      let given: string | undefined;
      if (by === "user" && outcome === "deny") into.yes.delete(same);
      else if (modelAsks && by === "user") remember(into.yes, same, [...(into.yes.get(same) ?? []), id]);
      else if (answer === "approved") { const [first, ...rest] = into.yes.get(same) ?? []; given = first; into.yes.set(same, rest); }
      if (outcome === "allow") for (const path of made.facts.paths) if (path.access === "write" && !path.guessed) remember(into.files, path.resolved, id);
      return given;
    });
    put(into, 1000, (hide) => {
      const given = usedYes();
      return {
        kind: "decision", id, ...(given ? { about: given } : {}), decided_at: at, outcome, by: by ?? null, answer: answer ?? null, reason: made.reason,
        // An answer the user gave to a question that was on the screen; what they allowed is not thereby safe.
        shown: waited !== undefined, ...(waited === undefined ? {} : { question: shown ?? unknown("not-told"), waited }), saved: hide.field("saved", saves ?? [], "decision", "saved"),
        delegate: judgement === undefined ? null : judgementOf(hide, judgement as Judgement),
        // The model can only ask about what Approve for me refused.
        overruled_delegate: by === "user" && outcome === "allow" && (modelAsks || ((judgement as { would?: string } | undefined)?.would === "ask" && !!(judgement as { flagged?: string[] }).flagged?.length)),
      };
    }, found);
  }

  /** What Approve for me answered. The words of an error can hold anything, so only that there were some. */
  const judgementOf = (hide: RecordHider, { error, ...judgement }: Judgement) => hide.judgement({ ...judgement, ...(error === undefined ? {} : { error: { omitted: "error-text", length: error.length } }) });
  /** What Approve for me was given of a call, and what of it is not as the call has it. */
  function differs(sent: Record<string, unknown>, event: GateEvent, facts: Facts | undefined): Loss[] {
    const found: Loss[] = [];
    const walk = (value: unknown, at: string): void => {
      if (typeof value === "string") {
        const cut = /<cut:(\d+)>$/.exec(value);
        if (cut) found.push({ at, what: "cut", before: Number(cut[1]), after: value.length - cut[0].length });
        const hidden = value.split(MASK).length - 1;
        if (hidden) found.push({ at, what: "hidden", count: hidden });
        if (value === "<more>") found.push({ at, what: "omitted", why: "too-deep" });
      } else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) walk(item, at ? `${at}.${key}` : key);
    };
    walk(sent, "");
    const call = sent.tool_call as { paths?: unknown[]; arguments?: unknown } | undefined;
    const fewer = (given: unknown, got: unknown, at: string): void => {
      if (!given || typeof given !== "object" || !got || typeof got !== "object") return;
      const [all, some] = [Object.values(given), Object.values(got)];
      if (some.length < all.length) found.push({ at, what: "items", before: all.length, after: some.length });
      some.forEach((item, index) => fewer(all[index], item, `${at}.${index}`));
    };
    if (facts && call?.paths && call.paths.length < facts.paths.length) found.push({ at: "tool_call.paths", what: "items", before: facts.paths.length, after: call.paths.length });
    if (call?.arguments !== undefined) fewer(event.input, call.arguments, "tool_call.arguments");
    if (PI_FILE_TOOLS.has(event.toolName)) found.push({ at: "tool_call.arguments", what: "omitted", why: "file-tool" });
    if (sent.user_request === undefined) found.push({ at: "user_request", what: "omitted", why: "no-message" });
    return found;
  }

  function stepOf(into: Held, hide: RecordHider, id: string, event: GateEvent, facts: Facts | undefined, step: Taken, asked: string | undefined, sent: boolean): Record<string, unknown> {
    // Only of what was sent can it be said that the record has it as it was sent.
    const nothingSent = (why: string) => ({ delegate_input_complete: whether([], [why]) });
    const message = asked === undefined ? undefined : into.hider.nameOf("sent", asked);
    switch (step.state) {
      case "built": {
        const { exact } = step;
        const made = JSON.parse(exact) as Record<string, unknown>;
        const before = step.before && asked !== undefined;
        const kept = before ? { ...made, user_request: { omitted: "before-collection", length: asked.length } } : made;
        const own = reachesOwn(event, facts);
        hide.knowPaths(...pathsOfCall(made.tool_call));
        const input = own ? { omitted: "own-data" } : hide.finish(hide.field("input", kept, "delegate", "input"));
        remember(into.inputs, id, whether(own ? ["own-data"] : [...(before ? ["message-before-collection"] : []), ...(JSON.stringify(input) === JSON.stringify(kept) ? [] : ["hidden-again"])], []));
        return { state: "built", model: step.model, bar: step.bar, input, digest: into.hider.nameOf("sent", exact), differs: differs(made, event, facts) };
      }
      case "sent": {
        remember(into.sent, into.hider.nameOf("key", step.key), { id, ...(message ? { message } : {}) });
        return { state: "sent", delegate_input_complete: into.inputs.get(id) ?? whether([], ["not-kept"]) };
      }
      case "reused": {
        const first = into.sent.get(into.hider.nameOf("key", step.key));
        return { state: "reused", about: first?.id ?? unknown("not-kept"), message_changed: first ? first.message !== message : unknown("not-kept"), judgement: judgementOf(hide, step.judgement), ...nothingSent("reused") };
      }
      case "answered": case "failed": return { state: step.state, judgement: judgementOf(hide, step.judgement), ...(sent ? {} : nothingSent("not-sent")) };
      default: return { state: step.state, why: step.why, ...nothingSent(step.state) };
    }
  }

  function outcome(handle: Handle, call: string, how: Record<string, unknown>): void {
    const into = now();
    if (!into || !handle.kept || handle.at.batch !== into.at.batch) return;
    const { id, found } = handle;
    put(into, 500, (hide) => ({ kind: "outcome", id, call, ...(hide.value("outcome", how) as Record<string, unknown>) }), found);
  }
  function tally(): void {
    const into = now();
    if (!into || !left.size) return;
    const counts = [...left].map(([name, count]) => { const [tool, reason] = JSON.parse(name) as [string, string]; return { tool, reason, count }; });
    left = new Map();
    put(into, 500, () => ({ kind: "tally", why: "left-to-chance", rate: SAMPLING.rate, counts }));
  }
  const entryKey = ({ scope, rule }: RuleEntry) => JSON.stringify([scope, rule]);

  return {
    /** Told by the gate, while a collection is under way. */
    witness: (): Witness | undefined => (now() ? witness : undefined),
    /** Refused before the rules judged it, or after they let it through, by something else of this package. */
    refused(call: { toolName: string; input: unknown; toolCallId: string; parentToolCallId?: string }, cwd: string, why: string): void {
      const into = now();
      if (!into) return;
      const allowed = running.get(call.toolCallId);
      if (allowed) { running.delete(call.toolCallId); outcome(allowed, call.toolCallId, { started: false, why }); return; }
      // Pi's own object, which others may change.
      const event: GateEvent = { toolName: call.toolName, input: structuredClone(call.input), toolCallId: call.toolCallId, ...(call.parentToolCallId ? { parentToolCallId: call.parentToolCallId } : {}) };
      const handle = open(event, into, cwd);
      request(into, handle, event, "refused", 1, undefined, undefined, why);
      put(into, 200, () => ({ kind: "decision", id: handle.id, outcome: "deny", by: why }));
    },
    /** What this extension's own bash knows of a command that ended. */
    ran(call: string, run: CommandRun | undefined): void { if (run && now() && running.has(call)) runs.set(call, run); },
    /** Pi's word that a call ended. Without a time the tool never ran. */
    ended(event: { toolCallId: string; isError?: boolean; durationMs?: number }): void {
      const handle = running.get(event.toolCallId);
      if (!handle) return;
      running.delete(event.toolCallId);
      const command = runs.get(event.toolCallId);
      runs.delete(event.toolCallId);
      const started = event.durationMs !== undefined;
      outcome(handle, event.toolCallId, {
        started, error: event.isError === true, ms: event.durationMs ?? null, ...(started ? {} : { why: unknown("stopped-or-refused-after") }),
        command: command ?? unknown("not-told"), result: started ? event.isError === true ? "error" : "no-error" : "not-run",
      });
    },
    runEnded(): void {
      for (const [call, handle] of running) outcome(handle, call, { started: "unknown", why: unknown("nothing-told") });
      running.clear(); runs.clear();
      coming = [];
      tally();
    },
    toolsChanged(): void { definitions = new Map(); },
    /** What the user, a program or an extension sends, on its way to the session. */
    input(event: { source?: string; text?: string }): void {
      if (!now()) return;
      const { run } = options.session();
      coming.push({ text: event.text ?? "", from: event.source === "extension" ? "extension" : event.source === "rpc" ? "rpc" : event.source === "interactive" && run.mode === "tui" ? "user" : "unknown" });
      if (coming.length > 50) coming.shift();
    },
    reached(message: { role?: string; content?: unknown; timestamp?: unknown } | undefined): void {
      if (message?.role !== "user" || !now()) return;
      unheard = true;
      // What the user allowed earlier for a call asked about is not used after they write again.
      const into = held;
      if (into) put(into, 0, () => void into.yes.clear());
      const text = textOf(message.content);
      const at = coming.findIndex((one) => one.text === text);
      // A template or a skill is written out on the way: with one message coming, that is the one.
      const [mine] = at >= 0 ? coming.splice(at, 1) : coming.length === 1 ? coming.splice(0) : [];
      if (mine && message.timestamp !== undefined) remember(authors, message.timestamp, mine.from);
    },
    /** The rules changed, here or in another window: which came and went, as this window sees it. */
    rules(snapshot: Snapshot): void {
      const into = now();
      // While the switch cannot be read, what the rules were before stays, for the next one that is told.
      if (!into && held) return;
      const before = rulesBefore;
      rulesBefore = into ? snapshot : undefined;
      if (!into || !before || before === snapshot) return;
      put(into, 2000, (hide, emit) => {
        const [old, fresh] = [new Set(before.entries.map(entryKey)), new Set(snapshot.entries.map(entryKey))];
        const list = (entries: readonly RuleEntry[], other: ReadonlySet<string>) => hide.field("rules", entries.filter((entry) => !other.has(entryKey(entry))).map(({ scope, rule, id, until }) => ({ scope, rule, ...(id ? { id } : {}), ...(until === undefined ? {} : { until }) })), "grant", "added");
        const [from, to] = [rulesOf(into, emit, before), rulesOf(into, emit, snapshot)];
        if (from.id === to.id) return undefined;
        return { kind: "grant", added: list(snapshot.entries, old), removed: list(before.entries, fresh), level: { before: before.rules.level, after: snapshot.rules.level }, rules_before: from.id, rules: to.id, by: unknown("seen-as-a-change") };
      });
    },
    /** A collection begins in this window, with the rules as they are. */
    started(snapshot: Snapshot): void { if (now()) rulesBefore ??= snapshot; },
    /** Turned off or cleared here: what waits is let go, and what is being written has ended when this resolves. */
    async stopped(): Promise<void> { off(); writer.resume(); await writer.flush(); },
    /** The session ends: writes what waits. */
    async close(): Promise<void> { tally(); await writer.flush(); },
    flush: writer.flush,
    status: writer.status,
  };
}

export type Diagnostics = ReturnType<typeof createDiagnostics>;
