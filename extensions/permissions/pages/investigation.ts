/**
 * The pages of a look at a tool's code: which tools can be looked at, the one question
 * before anything is sent, and what came back. Accepting a result goes through the same `store` as every
 * other suggestion; nothing here writes a rule itself.
 */
import type { ToolIdentity } from "../../../src/permissions/catalog.ts";
import { dependencyDir, fixRoots, packageDirOf } from "../../../src/investigation/scope.ts";
import type { Finding, Investigation } from "../../../src/investigation/store.ts";
import type { Offered } from "../../../src/permissions/rules/model.ts";
import type { RuleDecision } from "../../../src/permissions/evaluate/types.ts";
import { text } from "../copy.ts";
import { fromHome } from "../../shared/paths.ts";
import { pathInputs } from "../delegate-copy.ts";
import type { Investigations, Job, Outcome } from "../investigate.ts";
import type { DialogContext } from "./setup.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { hold } from "../../shared/screen.ts";
import { dialogs, type Acted, type Dialogs, type Option, type Shown } from "../../shared/dialog.ts";
import type { Seen } from "./main.ts";

const words = text.investigation;

type Model = NonNullable<ExtensionContext["model"]>;
type ThinkingLevel = NonNullable<ExtensionContext["thinkingLevel"]>;

export interface LookContext extends DialogContext {
  mode?: string;
  model?: ExtensionContext["model"];
  thinkingLevel?: ExtensionContext["thinkingLevel"];
  modelRegistry?: Pick<ExtensionContext["modelRegistry"], "getAvailable" | "stream" | "streamSimple">;
}

export interface LookDependencies {
  investigations: () => Promise<Investigations>;
  identify: (name: string) => ToolIdentity | undefined;
  /** A tool as Pi reports it: what the model is told, and where its code is. */
  tool: (name: string) => { description?: string; parameters?: unknown; sourceInfo?: { path?: string; baseDir?: string } } | undefined;
  toolNames: () => string[];
  /** The thinking level of the session, when the context does not say. */
  thinking: () => ThinkingLevel | undefined;
  /** The home folder, so the folders a look reads are named from `~`. */
  home?: string;
  /** The live view's module, loaded in one place only (see index.ts). */
  view: () => Promise<typeof import("./look-view.ts")>;
}

const label = (model: Model) => `${model.provider}/${model.id}`;

/** The tools that can be looked at: an extension's, with a directory of code. Pi's own tools have none. */
export async function lookable(dependencies: LookDependencies): Promise<{ name: string; dir: string }[]> {
  const found = await Promise.all(dependencies.toolNames().map(async (name) => {
    if (dependencies.identify(name)?.builtin !== false) return undefined;
    const dir = await packageDirOf(dependencies.tool(name)?.sourceInfo ?? {}).catch(() => undefined);
    return dir ? { name, dir } : undefined;
  }));
  return found.filter((item): item is { name: string; dir: string } => item !== undefined);
}

/**
 * The one question before anything is sent. It names the directories, what is left out, the model and its
 * thinking; the model can be changed, and the question then names the new one. Resolves to the model chosen, or undefined.
 */
async function consent(context: LookContext, dependencies: LookDependencies, tools: readonly string[], roots: readonly string[], signal?: AbortSignal): Promise<{ model: Model; thinking: ThinkingLevel } | undefined> {
  const available = context.modelRegistry?.getAvailable() ?? [];
  const first = context.model ?? available[0];
  if (!first || !context.modelRegistry) { context.ui.notify(words.noModel, "warning"); return undefined; }
  let model: Model = first;
  const thinking: ThinkingLevel = context.thinkingLevel ?? dependencies.thinking() ?? "off";
  const thinkingFor = (): ThinkingLevel => (model.reasoning === false ? "off" : thinking);
  // Nothing is kept by these questions: what they show is what is sent, once agreed to.
  const ask = dialogs(context, { fresh: async () => undefined, seen: () => undefined });
  const on = signal ? { signal } : {};
  const another = async () => {
    const chosen = await ask.ask(() => ({ title: words.whichModel, actions: available.map((item, place) => ({ id: `${place}`, label: label(item) })) }), on);
    if (chosen !== undefined) model = available[Number(chosen)] ?? model;
  };
  const picked = await ask.ask(() => ({ title: words.consent(tools, roots.map((root) => fromHome(root, dependencies.home)), label(model), thinkingFor()), actions: [{ id: "start", label: words.start(label(model), model === context.model, tools.length) }, { id: "another", label: words.another, again: true, act: another }, { id: "cancel", label: words.cancel }] }), on);
  return picked === "start" && !signal?.aborted ? { model, thinking: thinkingFor() } : undefined;
}

/** The look at `tool`, with what the user confirmed; undefined when there is nothing to read. */
async function jobOf(context: LookContext, dependencies: LookDependencies, tool: string, roots: readonly string[], chosen: { model: Model; thinking: ThinkingLevel }, earlier?: Investigation["finding"], fromToolSets?: boolean): Promise<Job | undefined> {
  const identity = dependencies.identify(tool);
  const info = dependencies.tool(tool);
  // What was confirmed is fixed now, as the directories really are; a link put in their place later reads nothing.
  const fixed = await fixRoots(roots);
  if (!identity || !info || !fixed.length || !context.modelRegistry) return undefined;
  return {
    tool, identity: { source: identity.source, schema: identity.schema, params: identity.params },
    description: info.description ?? "", parameters: info.parameters ?? {}, roots: fixed, model: chosen.model, thinking: chosen.thinking,
    registry: context.modelRegistry, ...(earlier ? { earlier } : {}), ...(fromToolSets ? { fromToolSets: true } : {}),
  };
}

/** How a look is started. `signal` takes its questions away, for a look asked for in a question during a task. `fromToolSets`: its result shows on the tool's row there, with no window for deciding. */
export interface LookStart { signal?: AbortSignal; roots?: string[]; earlier?: Investigation["finding"]; watch?: boolean; fromToolSets?: boolean }

/**
 * Asks, then starts the look in the background. `watch`, for a look started from the pages: its live view opens at once,
 * and the page comes back when the user leaves it; from a question during a task it does not, so the task is not held up
 *.
 */
export async function startLook(context: LookContext, dependencies: LookDependencies, tool: string, more: LookStart = {}): Promise<boolean> {
  return within(context, false, (on) => starting(on, dependencies, tool, more));
}

/**
 * One flow in the extension's one view (`screen.ts`): the question, the live view and the question again take each
 * other's place, with nothing between.
 */
async function within<T>(context: LookContext, over: boolean, run: (context: LookContext) => Promise<T>): Promise<T> {
  const screen = hold(context, { over });
  try { return await run(screen.context); } finally { screen.end(); }
}

async function starting(context: LookContext, dependencies: LookDependencies, tool: string, more: LookStart): Promise<boolean> {
  const identity = dependencies.identify(tool);
  const info = dependencies.tool(tool);
  const dir = await packageDirOf(info?.sourceInfo ?? {}).catch(() => undefined);
  if (!identity || !info || !dir) return false;
  const roots = [...new Set([dir, ...(more.roots ?? [])])];
  const chosen = await consent(context, dependencies, [tool], roots, more.signal);
  const job = chosen && await jobOf(context, dependencies, tool, roots, chosen, more.earlier, more.fromToolSets);
  if (!job) return false;
  (await dependencies.investigations()).start(job);
  if (more.watch) await watchThenRetry(context, dependencies, tool);
  return true;
}

/**
 * Several tools at once, from their page: one question names them all and their folders, then each is
 * read on its own in the background, as a look started alone. A tool already being read goes on as it is; one with no
 * code of its own is named and left out. One tool alone is the same as starting it from its own page.
 */
export async function startLooks(context: LookContext, dependencies: LookDependencies, tools: readonly string[], fromToolSets = false): Promise<boolean> {
  return within(context, false, (on) => startingAll(on, dependencies, tools, fromToolSets));
}

async function startingAll(context: LookContext, dependencies: LookDependencies, tools: readonly string[], fromToolSets: boolean): Promise<boolean> {
  const investigations = await dependencies.investigations();
  const reading = new Set(investigations.running());
  const can = new Map((await lookable(dependencies)).map((item) => [item.name, item.dir]));
  const missing = tools.filter((tool) => !can.has(tool));
  if (missing.length) context.ui.notify(words.cannotLook(missing), "info");
  const wanted = tools.filter((tool) => can.has(tool) && !reading.has(tool));
  if (wanted.length === 1) return startLook(context, dependencies, wanted[0]!, { watch: true, fromToolSets });
  if (!wanted.length) return false;
  const chosen = await consent(context, dependencies, wanted, [...new Set(wanted.map((tool) => can.get(tool)!))]);
  if (!chosen) return false;
  const jobs = (await Promise.all(wanted.map((tool) => jobOf(context, dependencies, tool, [can.get(tool)!], chosen, undefined, fromToolSets)))).filter((job): job is Job => job !== undefined);
  if (!jobs.length) return false;
  // Started in one go: no round can end between two of them.
  for (const job of jobs) investigations.start(job);
  // Their live view opens at once, as for one, Tab going from one to the next; without one, a word.
  if (context.mode !== "tui") context.ui.notify(words.startedSeveral(jobs.length), "info");
  await watchThenRetry(context, dependencies, jobs[0]!.tool);
  return true;
}

/**
 * Opens the live view of this round's looks, `first` shown first, Tab going to the others; leaving it leaves them
 * running. Resolves to the tool whose failed look is to be tried again. Nothing where there is no terminal.
 */
export async function watchLook(context: LookContext, dependencies: LookDependencies, first: string | undefined, over = false): Promise<string | undefined> {
  const investigations = await dependencies.investigations();
  if (context.mode !== "tui" || !investigations.looks().length) return undefined;
  // In the extension's one view: over a page that is open, or over another view when pressed there.
  const screen = hold(context, { over });
  try { return await (await dependencies.view()).showLook(screen.context.ui, investigations, over, first); } catch { return undefined; /* the view is unavailable: the looks go on all the same */ } finally { screen.end(); }
}

/**
 * A failed look tried again from the view: the same question, where another model can be chosen, then the job it ran with
 * (any look of the round can be the one).
 */
export async function tryAgain(context: LookContext, dependencies: LookDependencies, tool: string): Promise<void> {
  const job = (await dependencies.investigations()).job(tool);
  const more = job?.roots.slice(1) ?? [];
  await startLook(context, dependencies, tool, { watch: true, ...(more.length ? { roots: more } : {}), ...(job?.earlier ? { earlier: job.earlier } : {}), ...(job?.fromToolSets ? { fromToolSets: true } : {}) });
}

async function watchThenRetry(context: LookContext, dependencies: LookDependencies, first: string | undefined, over = false): Promise<void> {
  const again = await watchLook(context, dependencies, first, over);
  if (again) await tryAgain(context, dependencies, again);
}

/**
 * The key under Pi's editor: this round's looks in one view, one still reading first. `over`: pressed away from the editor, such as on a page, the view is drawn over it: one in the page's
 * place would end the page.
 */
export async function watchReading(context: LookContext, dependencies: LookDependencies, over = false): Promise<void> {
  await within(context, over, async (on) => watchThenRetry(on, dependencies, (await dependencies.investigations()).running()[0], over));
}

/** Whether a result is about the tool as it is now: judged by the tool the result was made for, not by a later look. */
export const current = (item: Investigation, identify: LookDependencies["identify"]) => {
  const now = identify(item.tool);
  return item.finding !== undefined && now?.source === item.finding.made.source && now?.schema === item.finding.made.schema;
};

/** The looks that came back with a result the user has not decided about yet. */
export async function results(dependencies: LookDependencies): Promise<Investigation[]> {
  return (await (await dependencies.investigations()).list()).filter((item) => item.finding);
}

/** Saves the rules results offer, as one, from what the page that offered them showed: resolves to whether they were saved, or `changed`. */
type Offers = readonly { offered: Offered; decision: RuleDecision }[];
type Store = (offers: Offers, seen: Seen) => Promise<boolean | "changed">;
type Pages = LookDependencies & { back: string; ignore: string };

/**
 * Accepts what each result suggests, as its page would, with the inputs it takes as paths (several at
 * once). A result for a tool that has changed since is not accepted, and the user is told; it can be read again. The
 * others are accepted as one: when one of them, or its tool's rule, changed meanwhile, none is, and it resolves
 * to `changed` (the first was saved and its result taken away before the second was found changed).
 */
export async function acceptResults(context: LookContext, dependencies: LookDependencies, items: readonly Investigation[], store: (offers: Offers) => Promise<boolean | "changed">): Promise<Acted> {
  const investigations = await dependencies.investigations();
  const outdated = items.filter((item) => item.finding && !current(item, dependencies.identify)).map((item) => item.tool);
  if (outdated.length) context.ui.notify(words.decide.outdated(outdated), "warning");
  const accepted = items.filter((item) => item.finding && current(item, dependencies.identify));
  if (!accepted.length) return;
  // Each result as it was shown, still, read again right before the rules are written: one another window
  // changed or dropped stops them all.
  if (!investigations.stillShown(accepted.map((item) => ({ tool: item.tool, finding: item.finding! })))) return "changed";
  const saved = await store(accepted.map((item) => {
    const finding = item.finding!;
    const { source, schema, params } = finding.made;
    return { offered: { kind: "tool", tool: item.tool, pathFields: [...finding.pathFields], ...(finding.readFields ? { readFields: [...finding.readFields] } : {}), source, schema, params: [...params] }, decision: finding.recommend === "ask" ? "ask" : "allow" };
  }));
  if (saved !== true) return saved === "changed" ? "changed" : undefined;
  // The rules are saved; a result that came back meanwhile is left, and the user is told.
  for (const item of accepted) if (said(context, item.tool, await investigations.accepted(item.tool, item.finding!), "accepted")) context.ui.notify(words.savedButNewer(item.tool), "info");
}

/** The window's rows: what `items` suggest, to accept all, go through one at a time, or leave. */
function resultActions(context: LookContext, ui: Dialogs<Seen>, dependencies: Pages, items: readonly Investigation[], store: Store, seen: Seen, later: string) {
  return [
    { id: "accept", label: words.decide.acceptAll(items.length), act: () => acceptResults(context, dependencies, items, (offers) => store(offers, seen)) },
    { id: "each", label: words.decide.oneByOne(items.length), opens: true as const, act: async () => { await ui.each(items, (item, seen) => resultShown(context, ui, { ...dependencies, back: words.decide.later }, item.tool, store, seen)); } },
    { id: "later", label: later },
  ];
}
const shownOf = (items: readonly Investigation[], dependencies: LookDependencies) => items.map((item) => ({ tool: item.tool, recommend: item.finding!.recommend, paths: pathInputs(item.finding!), outdated: !current(item, dependencies.identify) }));

/**
 * Once a round has ended: what each result suggests, and which looks failed. Only an answer ends what it
 * showed: closed without one, the results still wait. Left, each stays on its tool's row.
 * The view under the window goes once nothing is left to read or decide
 *, so "later" leaves it, with what was said to read.
 */
export async function decideRound(context: LookContext, ui: Dialogs<Seen>, dependencies: Pages, store: Store): Promise<void> {
  const investigations = await dependencies.investigations();
  let items: readonly Investigation[] = [];
  const answer = await ui.ask(async (seen) => {
    items = investigations.waiting();
    if (!items.length) return undefined;
    const failed = investigations.looks().filter((look) => look.state === "failed").map((look) => look.tool);
    return { title: words.decide.title(shownOf(items, dependencies), failed), actions: resultActions(context, ui, dependencies, items, store, seen, words.decide.later) };
  });
  if (answer === undefined) return;
  if (!investigations.running().length && !investigations.waiting().length) try { (await dependencies.view()).closeLooks(); } catch { /* no view to close */ }
  // Gone through one at a time, only what was decided has its answer; what was left still waits, as after Esc.
  if (answer !== "each") investigations.answered(items);
}

/**
 * The window for tools ticked on their page: it says so and offers to cancel. Gives the tools decided:
 * those whose result is gone, accepted or dropped. What the user left, or what could not be saved, is not, whichever way
 * through the window it went (gone through one at a time and left, every tool counted as decided).
 */
export async function decideResults(context: LookContext, ui: Dialogs<Seen>, dependencies: Pages, tools: readonly string[], store: Store): Promise<readonly string[]> {
  const investigations = await dependencies.investigations();
  const resultsOf = async () => { const all = await investigations.list(); return tools.flatMap((tool) => all.filter((item) => item.tool === tool && item.finding)); };
  const asked = (await resultsOf()).map((item) => item.tool);
  if (!asked.length) return [];
  await ui.ask(async (seen) => {
    const items = await resultsOf();
    if (!items.length) return undefined;
    return { title: words.decide.chosenTitle(shownOf(items, dependencies)), actions: resultActions(context, ui, dependencies, items, store, seen, words.cancel) };
  });
  const left = new Set((await investigations.list()).filter((item) => item.finding).map((item) => item.tool));
  return asked.filter((tool) => !left.has(tool));
}

/**
 * What came back for `tool`, and what can be done with it: accept it, as it is or with other inputs as paths; read a
 * dependency too, after another question; look again; or not be offered it again. Each is done to the result shown.
 */
export async function showResult(context: LookContext, ui: Dialogs<Seen>, dependencies: Pages, tool: string, store: Store): Promise<void> {
  await ui.ask((seen) => resultShown(context, ui, dependencies, tool, store, seen));
}

/** The same as a question shows it; nothing once there is no result. */
async function resultShown(context: LookContext, ui: Dialogs<Seen>, dependencies: Pages, tool: string, store: Store, seen: Seen): Promise<Shown | undefined> {
  const investigations = await dependencies.investigations();
  const latest = (await investigations.list()).find((other) => other.tool === tool);
  const finding = latest?.finding;
  if (!latest || !finding) return undefined;
  const fresh = current(latest, dependencies.identify);
  const accept = async (decision: RuleDecision): Promise<Acted> => {
    // The rule is for the tool the result was made for; `store` refuses it if that tool is something else by now.
    const { source, schema, params } = finding.made;
    const offered: Offered = { kind: "tool", tool, pathFields: [...finding.pathFields], ...(finding.readFields ? { readFields: [...finding.readFields] } : {}), source, schema, params: [...params] };
    // The result as shown, still, read again right before the rule is written.
    if (!investigations.stillShown([{ tool, finding }])) return "changed";
    // Only a rule that was saved takes the result away; one that holds for this session only leaves it to accept again.
    const saved = await store([{ offered, decision }], seen);
    if (saved !== true) return saved === "changed" ? "changed" : undefined;
    const outcome = await investigations.accepted(tool, finding);
    // The rule is saved either way; a result that came back meanwhile is left, and shown.
    if (outcome === "changed") { context.ui.notify(words.savedButNewer(tool), "info"); return "again"; }
    said(context, tool, outcome, "accepted");
  };
  const dependenciesFound = (await Promise.all(finding.dependencies.map(async (name) => {
    const dir = await dependencyDir(latest.roots[0]!, name).catch(() => undefined);
    return dir ? { name, dir } : undefined;
  }))).filter((found): found is { name: string; dir: string } => found !== undefined);
  // Both rules can be accepted; the one the look suggests comes first.
  const rules: Option[] = [{ id: "allow", label: words.accept(tool, pathInputs(finding)), act: () => accept("allow") }, { id: "ask", label: words.acceptAsk(tool), act: () => accept("ask") }];
  return {
    title: words.detail({ ...latest, finding }, pathInputs(finding), !fresh),
    // The rules it offers, and apart below them, what else can be done.
    items: fresh ? (finding.recommend === "ask" ? rules.reverse() : rules) : [],
    actions: [
      ...(fresh ? [{ id: "change", label: words.change, opens: true as const, again: true as const, act: () => choosePaths(context, ui, investigations, tool, finding) }] : []),
      ...(fresh && finding.pathFields.length ? [{ id: "reads", label: words.changeReads, opens: true as const, again: true as const, act: () => chooseReads(context, ui, investigations, tool, finding) }] : []),
      ...dependenciesFound.map((found) => ({ id: `also:${found.name}`, label: words.alsoRead(found.name), opens: true as const, act: async () => { await startLook(context, dependencies, tool, { roots: [...latest.roots, found.dir], earlier: finding, watch: true }); } })),
      { id: "again", label: words.again, opens: true, act: async () => { await startLook(context, dependencies, tool, { roots: latest.roots.slice(1), watch: true }); } },
      { id: "ignore", label: dependencies.ignore, removes: true, act: async () => (said(context, tool, await investigations.remove(tool, finding), "dropped") ? "changed" : undefined) },
      { id: "back", label: dependencies.back },
    ],
  };
}

/**
 * Tells the user what could not be saved, named by what was done; true when the result changed
 * meanwhile, which the page says as every page does and shows as it is now.
 */
function said(context: LookContext, tool: string, outcome: Outcome, done: "accepted" | "dropped" | "edited"): boolean {
  if (outcome === "not-saved") context.ui.notify(done === "accepted" ? words.notSaved.accepted(tool) : words.notSaved[done], "warning");
  return outcome === "changed";
}

/** Which inputs are paths: each one switched at once, on the result as it is now. ← ends it. */
async function choosePaths(context: LookContext, ui: Dialogs<Seen>, investigations: Investigations, tool: string, shown: Finding): Promise<void> {
  const now = async () => (await investigations.list()).find((item) => item.tool === tool)?.finding ?? shown;
  await ui.list(async () => {
    const finding = await now();
    return {
      title: words.pathsTitle(tool),
      items: shown.made.params.map((name) => ({ id: `param:${name}`, label: name, toggle: finding.pathFields.includes(name), act: async (): Promise<Acted> => {
        const on = finding.pathFields.includes(name);
        const outcome = await investigations.edit(tool, finding, on ? finding.pathFields.filter((field) => field !== name) : [...finding.pathFields, name], finding.readFields ?? []);
        return said(context, tool, outcome, "edited") ? "changed" : undefined;
      } })),
    };
  });
}

/** Which of the inputs that are paths are only read, switched the same way. */
async function chooseReads(context: LookContext, ui: Dialogs<Seen>, investigations: Investigations, tool: string, shown: Finding): Promise<void> {
  const now = async () => (await investigations.list()).find((item) => item.tool === tool)?.finding ?? shown;
  await ui.list(async () => {
    const finding = await now();
    const reads = finding.readFields ?? [];
    return {
      title: words.readsTitle(tool),
      items: finding.pathFields.map((name) => ({ id: `reads:${name}`, label: name, toggle: reads.includes(name), act: async (): Promise<Acted> => {
        const outcome = await investigations.edit(tool, finding, finding.pathFields, reads.includes(name) ? reads.filter((field) => field !== name) : [...reads, name]);
        return said(context, tool, outcome, "edited") ? "changed" : undefined;
      } })),
    };
  });
}
