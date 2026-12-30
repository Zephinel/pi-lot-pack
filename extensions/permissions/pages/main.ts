/**
 * `/permissions`: a few lines of status and, below them, every setting, in groups. Changing something takes effect at once; there is no preview step and nothing to copy.
 * Every page shows, takes the answer and acts on it through `dialog.ts`.
 */
import type { Offered } from "../../../src/permissions/rules/model.ts";
import type { AuditEntry, AuditLog } from "../../../src/permissions/audit-log.ts";
import type { RuleCount } from "../../../src/permissions/allowed-counts.ts";
import type { ToolIdentity } from "../../../src/permissions/catalog.ts";
import type { Investigation } from "../../../src/investigation/store.ts";
import type { RuleDecision } from "../../../src/permissions/evaluate/types.ts";
import { neverAssignable } from "../../../src/permissions/evaluate/variables.ts";
import { keptClosed } from "../../../src/permissions/evaluate/paths.ts";
import { allowChangesNothing, namesOnePush, typedPrefix } from "../../../src/permissions/evaluate/commands.ts";
import { ruleKey, ruleOf, stillFor, type StoredToolRule } from "../../../src/permissions/rules/model.ts";
import { mergeToolRules, toolRuleApplies, type Change, type RuleEntry, type RuleInput, type RulesStore, type Scope, type Seen as RulesSeen } from "../../../src/permissions/rules/store.ts";
import { LEVEL_CHOICES, text } from "../copy.ts";
import { fromHome } from "../../shared/paths.ts";
import { pickPath } from "../../shared/path-picker.ts";
import { pathInputs } from "../delegate-copy.ts";
import { trustDirectory } from "../commands.ts";
import type { SandboxSeen } from "../sandbox.ts";
import { acceptResults, current, decideResults, decideRound, lookable, results, showResult, startLook, startLooks, tryAgain, watchLook, type LookContext, type LookDependencies } from "./investigation.ts";
import { hold } from "../../shared/screen.ts";
import { dialogs, type Acted, type Batch, type Dialogs, type Option, type Shown } from "../../shared/dialog.ts";
import { confirmPass } from "./setup.ts";
import { openDelegate, type DelegateContext } from "./delegate.ts";
import type { Spent } from "../delegate.ts";
import { openDiagnostics, openExport, type DiagnosticsControl } from "./diagnostics.ts";
import { openSandbox, sandboxedInPass, type SandboxControl } from "./sandbox.ts";

export interface PageContext extends LookContext {
  mode?: string;
}

export interface PageDependencies {
  rules: RulesStore;
  log: AuditLog;
  home: string;
  resolve: (path: string) => string;
  projectRoot: () => string;
  /** Names of the tools Pi currently has, and what a tool is. */
  toolNames: () => string[];
  identify: (name: string) => ToolIdentity | undefined;
  /** Where programs keep temporary files: a folder there is not offered as yours. */
  temporary: () => readonly string[];
  /** What the approve-for-me delegate has cost in this session. */
  delegateSpent?: () => Spent;
  /** Looks at tools' code; without it the pages offer none. */
  look?: LookDependencies;
  /** How often a name outside the list of variables was allowed; removing a name starts it again. */
  assignable?: { reset(name: string): void };
  /** The sandbox (16.1): its row opens its guide or its page. Absent, the page has no row for it. */
  sandbox?: SandboxControl;
  /** How an allow rule fared in the log (`RuleEntry.id`). Absent, the rule list says nothing of it. */
  ruleCount?: (id: string) => RuleCount;
  /** Permission diagnostics. Absent, the page has no row for them. */
  diagnostics?: DiagnosticsControl;
}

/** What the pages read, as each store knows it when a page is shown: what is chosen there is saved from it. */
export interface Seen { rules: RulesSeen; sandbox?: SandboxSeen }

/** The pages' way to show, answer and act, reading the rules' files again before each page is shown. */
/**
 * The last moment of a day typed as `YYYY-MM-DD`, in this computer's time, in milliseconds; `undefined` when it is not
 * such a day.
 */
export function lastMoment(typed: string): number | undefined {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typed.trim());
  if (!day) return undefined;
  const [year, month, date] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const end = new Date(year, month - 1, date, 23, 59, 59, 999);
  return end.getFullYear() === year && end.getMonth() === month - 1 && end.getDate() === date ? end.getTime() : undefined;
}

export const pagesOf = (context: Parameters<typeof dialogs>[0], rules: RulesStore, sandbox?: Pick<SandboxControl, "seen">): Dialogs<Seen> => dialogs<Seen>(context, {
  fresh: async () => { await rules.checkStale(true); },
  seen: () => ({ rules: rules.seen(), ...(sandbox ? { sandbox: sandbox.seen() } : {}) }),
});

// All wording comes from `copy.ts`; these are short names for the parts this page uses most.
const page = text.page;
const words = text.investigation;
const BACK = page.back;
const WHERE = page.where;
const DECISION = page.decision;
const TOOL_VALUES = [page.toolDefault, DECISION.allow, DECISION.ask, DECISION.deny];
const levelLabel = page.levelShort;
const describeCommand = page.describeCommand;
/** Where a rule the user can change comes from: not built in. */
const OWN: RuleEntry["scope"][] = ["global", "project", "session"];
const DECISIONS = Object.keys(page.decisionChoices) as RuleDecision[];
const back: Option = { id: "back", label: BACK };

/**
 * What a listed rule is, from its data, never from its words (two folders cut
 * to the same words were one row, and the wrong rule was removed): its scope and what it matches.
 */
const idOf = (entry: RuleEntry) => `rule:${entry.scope}:${ruleKey(entry.rule)}`;

/**
 * `start`: a page to open at once instead of the main one; `round`, the window about what waits once looks have ended
 *, on its own.
 */
export async function openPermissions(context: PageContext, dependencies: PageDependencies, start?: "tools" | "log" | "delegate" | "diagnostics" | "export" | "round", over = false): Promise<void> {
  // One flow in the extension's one view: each page takes the place of the last, and Pi's editor never shows between
  // them. `over`: opened while another view is on the screen, it is drawn over that one.
  const shown = hold(context, { over });
  try { await openPages(shown.context, dependencies, start); } finally { shown.end(); }
}

async function openPages(context: PageContext, dependencies: PageDependencies, start?: "tools" | "log" | "delegate" | "diagnostics" | "export" | "round"): Promise<void> {
  const { rules, log } = dependencies;
  const ui = pagesOf(context, rules, dependencies.sandbox);
  const entries = (type: RuleInput["type"]) => rules.current().entries.filter((entry) => entry.rule.type === type);
  /** The entry with this identity as it is now. */
  const entryNow = (id: string) => rules.current().entries.find((entry) => idOf(entry) === id);
  const removable = (entry: RuleEntry): entry is RuleEntry & { scope: Scope } => entry.scope !== "built-in";
  const fixed = () => context.ui.notify(page.fixedBuiltIn, "warning");
  /** Says that a change was not saved: it holds for this session only. */
  const notSaved = (words: string = text.entry.saveFailed) => context.ui.notify(words, "warning");
  /** A rule typed on a page, saved, and said when it could not be. */
  const addRule = async (change: Change | readonly Change[]): Promise<void> => { if (!(await rules.apply(change)).saved) notSaved(); };
  /** A change chosen from what `seen` was: refused when another window changed it meanwhile. */
  const apply = async (change: Change | readonly Change[], seen: Seen): Promise<Acted> => ((await rules.apply(change, seen.rules)).changed ? "changed" : undefined);
  /** The same, saying when it could not be saved. */
  const applyTold = async (change: Change | readonly Change[], seen: Seen): Promise<Acted> => {
    const result = await rules.apply(change, seen.rules);
    if (result.changed) return "changed";
    if (!result.saved) notSaved();
  };
  /** A rule's row: opening it asks about it, or says it cannot be changed here. */
  const ruleRow = (entry: RuleEntry, label: string, open: (id: string) => Promise<unknown>): Option => ({
    id: idOf(entry), label, opens: removable(entry), act: async () => { if (!removable(entry)) fixed(); else await open(idOf(entry)); },
    ...(removable(entry) ? { remove: (seen: Seen) => applyTold({ kind: "remove", scope: entry.scope, rule: entry.rule }, seen) } : {}),
  });
  /** The rules as a page showed them, by what each is: what its acts are made from. */
  const shownRules = () => new Map(rules.current().entries.map((entry) => [idOf(entry), entry]));
  /** The rules of the ticked rows, as the page showed them, that can be changed here; those that cannot are named once. */
  const changeable = (rows: readonly Option[], shown: ReadonlyMap<string, RuleEntry>) => {
    const all = rows.flatMap((row) => { const entry = shown.get(row.id); return entry ? [entry] : []; });
    const ours = all.filter(removable);
    if (ours.length < all.length) context.ui.notify(page.batch.fixed(all.length - ours.length), "warning");
    return ours;
  };
  /** How many of the ticked rows have a rule that can be changed here: what an action for them counts. */
  const ours = (rows: readonly Option[]) => rows.filter((row) => { const entry = entryNow(row.id); return entry && removable(entry); }).length;
  /** With none of them, an action cannot be used, and says why. */
  const noneOurs = (rows: readonly Option[]) => (ours(rows) ? undefined : page.batch.allFixed);
  const removeAll = (seen: Seen, shown = shownRules()): Batch => ({
    id: "remove", removes: true,
    label: (rows) => page.batch.remove(ours(rows)),
    unusable: noneOurs,
    act: async (rows) => ((await apply(changeable(rows, shown).map((entry) => ({ kind: "remove" as const, scope: entry.scope, rule: entry.rule })), seen)) === "changed" ? "changed" : rows.map((row) => row.id)),
  });

  /** A folder's own choices: what Pi may do there, or taking it away. A refused folder is only taken away here. */
  const directory = (id: string) => ui.ask((seen) => {
    const entry = entryNow(id);
    if (!entry || !removable(entry)) return undefined;
    const rule = entry.rule as Extract<RuleInput, { type: "directory" }>;
    const other = rule.access === "blocked" ? undefined : rule.access === "read-and-change" ? page.directories.makeReadOnly : page.directories.allowChanges;
    return {
      title: page.directories.about(rule.path, rule.access, WHERE[entry.scope]),
      actions: [
        ...(other ? [{ id: "other", label: other, act: () => apply({ kind: "add", scope: entry.scope, rule: { ...rule, access: rule.access === "read-and-change" ? "read-only" : "read-and-change" } }, seen) }] : []),
        { id: "remove", label: page.remove, removes: true, act: () => apply({ kind: "remove", scope: entry.scope, rule }, seen) },
        back,
      ],
    };
  });

  async function directories(): Promise<void> {
    await ui.list((seen) => ({
      title: page.directories.title,
      items: entries("directory").map((entry) => {
        const rule = entry.rule as Extract<RuleInput, { type: "directory" }>;
        return ruleRow(entry, page.directories.line(fromHome(rule.path, dependencies.home), rule.access, WHERE[entry.scope]), directory);
      }),
      actions: [{ id: "add", label: page.directories.add, opens: true, act: addDirectory }],
      batch: [removeAll(seen)],
    }));
  }
  /** A folder chosen from this one (its own and its project's are under Go to, unless listed); then what Pi may do there. */
  async function addDirectory(): Promise<void> {
    const cwd = dependencies.resolve(context.cwd);
    const root = dependencies.resolve(dependencies.projectRoot());
    // A folder already on the list is changed from its own row.
    const listed = entries("directory").map((entry) => (entry.rule as { path: string }).path);
    const shortcuts = [...new Set([cwd, root])].filter((path) => !listed.includes(path)).map((path) => ({ label: fromHome(path, dependencies.home), path }));
    const path = await pickPath(context, { title: page.directories.which, pick: "folder", start: cwd, shortcuts, home: dependencies.home });
    if (!path) return;
    const access = await ui.ask(() => ({ title: page.directories.whatMay(path), actions: [{ id: "read-and-change", label: page.directories.readAndChange }, { id: "read-only", label: page.directories.onlyRead }] }));
    if (access === "read-and-change" || access === "read-only") context.ui.notify(await trustDirectory(context, dependencies, path, access));
  }

  /** Lets Pi open files matching `pattern` though they look like they hold passwords or keys, once the user confirms. */
  async function openFile(pattern: string): Promise<void> {
    const yes = await ui.ask(() => ({ title: `${page.protected.exceptionConfirmTitle}\n${page.protected.exceptionConfirmBody(fromHome(pattern, dependencies.home))}`, actions: [{ id: "yes", label: page.yes }, { id: "no", label: page.no }] }));
    if (yes === "yes") await addRule({ kind: "add", scope: "global", rule: { type: "exception", pattern } });
  }

  async function protectedPaths(): Promise<void> {
    const pattern = (entry: RuleEntry) => (entry.rule as { pattern: string }).pattern;
    /**
     * A rule's own page: taking it away, and for an exception when it ends: set, changed or taken away. A date
     * is the last day it holds; what is written is compared with what the page showed.
     */
    const remove = (id: string) => ui.ask((seen) => {
      const entry = entryNow(id);
      if (!entry) return undefined;
      const exception = entry.rule.type === "exception" ? entry.rule : undefined;
      const ending: Option[] = !exception ? [] : [
        { id: "until", label: entry.until === undefined ? page.protected.setEnd : page.protected.changeEnd, opens: true, act: async (): Promise<Acted> => {
          const typed = (await context.ui.input?.(page.protected.endInput, entry.until === undefined ? undefined : page.protected.day(entry.until)))?.trim();
          if (!typed) return;
          const at = lastMoment(typed);
          if (at === undefined) return void context.ui.notify(page.protected.endInvalid(typed), "warning");
          if (at <= Date.now()) return void context.ui.notify(page.protected.endPast(typed), "warning");
          return applyTold({ kind: "add", scope: "global", rule: { type: "exception", pattern: exception.pattern, expiresAt: new Date(at).toISOString() } }, seen);
        } },
        ...(entry.until === undefined ? [] : [{ id: "forever", label: page.protected.removeEnd, act: () => applyTold({ kind: "add", scope: "global", rule: { type: "exception", pattern: exception.pattern } }, seen) }]),
      ];
      return { title: entry.until === undefined ? pattern(entry) : `${pattern(entry)}\n${page.protected.endsLine(entry.until, Date.now())}`, actions: [...ending, { id: "remove", label: page.remove, removes: true, act: () => apply({ kind: "remove", scope: "global", rule: entry.rule }, seen) }, back] };
    });
    // The user's own rules are the list; the built-in ones are read on a page of their own, a folder and what is in it
    // on one line.
    const own = (type: "secret" | "exception") => entries(type).filter((entry) => entry.scope !== "built-in");
    const builtIn = (type: "secret" | "exception") => {
      const patterns = entries(type).filter((entry) => entry.scope === "built-in").map(pattern);
      return patterns.filter((item) => !(item.endsWith("/**") && patterns.includes(item.slice(0, -3))))
        .map((item) => page.protected.builtInLine(type === "exception", patterns.includes(`${item}/**`) ? page.protected.folderAndAll(item) : item));
    };
    const builtInCount = () => entries("secret").concat(entries("exception")).filter((entry) => entry.scope === "built-in").length;
    await ui.list((seen) => ({
      title: page.protected.title,
      items: [
        ...own("secret").map((entry) => ruleRow(entry, page.protected.never(pattern(entry), WHERE[entry.scope]), remove)),
        ...own("exception").map((entry) => ruleRow(entry, page.protected.except(pattern(entry), entry.until === undefined ? WHERE[entry.scope] : page.protected.whereUntil(WHERE[entry.scope], entry.until, Date.now())), remove)),
        ...(own("secret").length + own("exception").length ? [] : [{ id: "none", label: page.protected.noneYet }]),
      ],
      actions: [
        ...(builtInCount() ? [{ id: "built-in", label: page.protected.builtIn(builtInCount()), opens: true as const, act: async () => { await ui.ask(() => ({ title: page.protected.builtInPage([...builtIn("secret"), ...builtIn("exception")]), actions: [back] })); } }] : []),
        { id: "add", label: page.protected.add, opens: true, act: async () => {
          const typed = await context.ui.input?.(page.protected.addInput);
          if (typed) await addRule({ kind: "add", scope: "global", rule: { type: "secret", pattern: typed.trim() } });
        } },
        { id: "exception", label: page.protected.addException, opens: true, act: async () => {
          const typed = (await context.ui.input?.(page.protected.exceptionInput))?.trim();
          if (typed) await openFile(typed);
        } },
      ],
      batch: [removeAll(seen)],
    }));
  }

  /** The decisions, as a question offers them, each with its words. */
  const decisionChoices = (act?: (decision: RuleDecision) => () => Promise<Acted>) => DECISIONS.map((decision) => ({ id: decision, label: page.decisionChoices[decision], ...(act ? { act: act(decision) } : {}) }));

  /** Whether a rule for commands would do nothing as an allow (one for an exact line always does something). */
  const idle = (rule: { prefix?: readonly string[] }) => rule.prefix !== undefined && allowChangesNothing(rule.prefix);
  /** The decisions for such a rule: no Allow where it would do nothing, and the title says why. */
  const choicesFor = (rule: { prefix?: readonly string[] }, act?: (decision: RuleDecision) => () => Promise<Acted>) => decisionChoices(act).filter((item) => item.id !== "allow" || !idle(rule));
  const titleFor = (rule: { prefix?: readonly string[] }, title: string) => {
    const note = idle(rule) ? page.commands.cannotAllow : rule.prefix && namesOnePush(rule.prefix) ? page.commands.allowsOnePush : undefined;
    return note ? `${title}\n\n${note}` : title;
  };

  /** How an allow rule fared in the log: none for another rule, or one the log does not name as overruled. */
  const fared = (entry: RuleEntry) => (entry.rule.type === "command" && entry.rule.decision === "allow" && entry.id !== undefined ? dependencies.ruleCount?.(entry.id) : undefined);
  /** An allow rule that, in the log, held only for commands Pi still asked about. */
  const onlyAsked = (entry: RuleEntry) => { const count = fared(entry); return count !== undefined && count.asked > 0 && count.allowed === 0; };
  /** On a rule's own page: what the log says of it, where it was overruled at least once. */
  const faredLines = (entry: RuleEntry) => { const count = fared(entry); return count?.asked ? [page.commands.inLog(count.allowed, count.asked), ...(count.last ? [page.commands.lastAsked(count.last)] : [])] : []; };

  async function commands(): Promise<void> {
    // Its decisions, and apart below them, taking it away.
    const command = (id: string) => ui.ask((seen) => {
      const entry = entryNow(id);
      if (!entry || !removable(entry)) return undefined;
      const rule = entry.rule as Extract<RuleInput, { type: "command" }>;
      return {
        title: titleFor(rule, [describeCommand(rule), ...faredLines(entry)].join("\n\n")),
        items: choicesFor(rule, (decision) => () => apply({ kind: "add", scope: entry.scope, rule: { ...rule, decision } }, seen)),
        actions: [{ id: "remove", label: page.remove, removes: true, act: () => apply({ kind: "remove", scope: entry.scope, rule }, seen) }, back],
      };
    });
    await ui.list((seen) => { const shown = shownRules(); return {
      title: page.commands.title,
      items: entries("command").map((entry) => {
        const rule = entry.rule as Extract<RuleInput, { type: "command" }>;
        const shownDecision = rule.decision !== "allow" ? DECISION[rule.decision] : idle(rule) ? page.commands.noEffect(DECISION.allow) : onlyAsked(entry) ? page.commands.stillAsked(DECISION.allow) : DECISION.allow;
        return ruleRow(entry, page.commands.line(rule, shownDecision, WHERE[entry.scope]), command);
      }),
      actions: [
        { id: "add", label: page.commands.add, opens: true, act: async () => {
          const typed = (await context.ui.input?.(page.commands.addInput))?.trim();
          if (!typed) return;
          const prefix = typedPrefix(typed);
          if (!prefix) return void context.ui.notify(page.commands.notOneCommand(typed), "warning");
          // One question: which decision, for this project unless the row above them says otherwise.
          let where: "project" | "global" = "project";
          const picked = await ui.ask(() => ({ title: titleFor({ prefix }, page.commands.startingWith(prefix.join(" "))), items: choicesFor({ prefix }), actions: [{ id: "where", label: where === "project" ? page.commands.inProject : page.commands.everywhere, again: true, act: () => { where = where === "project" ? "global" : "project"; } }] }));
          if (picked) await addRule({ kind: "add", scope: where, rule: { type: "command", prefix, decision: picked as RuleDecision } });
        } },
        { id: "variables", label: page.commands.variables(rules.current().assignable.length), opens: true, act: variables },
      ],
      batch: [
        // Several rules at once: taken away, or each changed to the same decision, chosen on a page of its own.
        removeAll(seen, shown),
        { id: "change", label: (rows) => page.batch.change(ours(rows)), unusable: noneOurs, act: async (rows) => {
          // What is written is each rule as the list showed it, with the decision chosen.
          const chosen = changeable(rows, shown).map((entry) => ({ scope: entry.scope, rule: entry.rule as Extract<RuleInput, { type: "command" }> }));
          // Where an allow would do nothing for any of them, it is not a choice; for some, they stay as they are.
          const none = chosen[0] && chosen.every(({ rule }) => idle(rule)) ? chosen[0].rule : {};
          const decision = await ui.ask(() => ({ title: titleFor(none, page.batch.changeTitle(chosen.map(({ rule }) => describeCommand(rule)))), items: choicesFor(none) })) as RuleDecision | undefined;
          if (!decision) return [];
          const able = decision === "allow" ? chosen.filter(({ rule }) => !idle(rule)) : chosen;
          if (able.length < chosen.length) context.ui.notify(page.commands.notAllowed(chosen.length - able.length), "warning");
          if (!able.length) return [];
          const changes = able.map(({ scope, rule }) => ({ kind: "add" as const, scope, rule: { ...rule, decision } }));
          return (await apply(changes, seen)) === "changed" ? "changed" : rows.map((row) => row.id);
        } },
      ],
    }; });
  }

  /** The list of variables a command can set without a question: the default names and the user's, all removable. */
  async function variables(): Promise<void> {
    // Names taken away, from what the list showed; the count of each starts again.
    const remove = async (names: readonly string[], seen: Seen): Promise<Acted> => {
      const result = await rules.apply({ kind: "assignable", remove: names }, seen.rules);
      if (result.changed) return "changed";
      if (!result.saved) notSaved();
      for (const name of names) dependencies.assignable?.reset(name);
    };
    const name = (id: string) => ui.ask((seen) => {
      const listed = rules.current().assignable.find((item) => `name:${item}` === id);
      return listed === undefined ? undefined : { title: listed, actions: [{ id: "remove", label: page.remove, removes: true, act: () => remove([listed], seen) }, back] };
    });
    await ui.list((seen) => ({
      title: page.commands.variablesTitle,
      items: rules.current().assignable.map((item) => ({ id: `name:${item}`, label: item, opens: true as const, act: async () => { await name(`name:${item}`); }, remove: () => remove([item], seen) })),
      actions: [{ id: "add", label: page.commands.addVariable, opens: true, act: async () => {
        const typed = (await context.ui.input?.(page.commands.variableInput))?.trim();
        if (!typed) return;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(typed)) return void context.ui.notify(page.commands.variableInvalid(typed), "warning");
        if (neverAssignable(typed)) return void context.ui.notify(page.commands.variableNever(typed), "warning");
        const { saved } = await rules.apply({ kind: "assignable", add: [typed] });
        if (!saved) context.ui.notify(text.entry.saveFailed, "warning");
      } }],
      batch: [{ id: "remove", removes: true, label: (rows) => page.batch.remove(rows.length), act: async (rows) => ((await remove(rows.map((row) => row.label), seen)) === "changed" ? "changed" : rows.map((row) => row.id)) }],
    }));
  }

  /**
   * The one way a page stores what questions or results offered, all as one decision: a command for this
   * project, the rest for good, or for this session. An offer for a tool that is something else by now is not stored,
   * nor are the others; the page says so. `seen`: what the page that offered them showed; another window's rule for
   * one of them since stops them all.
   */
  async function store(offers: readonly { offered: Offered; decision: RuleDecision }[], forSession: boolean, seen?: Seen): Promise<boolean | "changed"> {
    const other = offers.find(({ offered }) => !stillFor(offered, dependencies.identify));
    if (other) { context.ui.notify(page.toolChanged(other.offered.kind === "tool" ? other.offered.tool : ""), "warning"); return false; }
    // Resolves to whether they were saved; what was not holds for this session, and the user is told (statement 5).
    const result = await rules.apply(offers.map(({ offered, decision }) => {
      const rule = ruleOf(offered, decision);
      return { kind: "add" as const, scope: forSession ? "session" as const : rule.type === "command" ? "project" as const : "global" as const, rule };
    }), seen?.rules);
    if (result.changed) return "changed";
    if (!result.saved) notSaved();
    return result.saved;
  }
  const isCommand = (offered: Offered) => offered.kind === "command" || offered.kind === "command-exact";
  const lookPages = dependencies.look && { ...dependencies.look, back: BACK, ignore: words.dropResult };

  // What each tool's row says, and so what the main page counts: one reading for both.
  // The value shown is what applies now: where scopes disagree, the more careful rule; and an
  // allow given to an earlier shape of the tool is kept but shown as asking once more.
  const value = (name: string) => {
    const identity = dependencies.identify(name);
    const stored = rules.current().tools.filter((item) => item.tool === name);
    // The same test the gate uses, so the list says what will happen.
    const rule = mergeToolRules(stored.filter((item) => toolRuleApplies(item, identity)))[0];
    return rule ? DECISION[rule.decision] : stored.some((item) => item.decision === "allow") ? page.toolChangedValue : TOOL_VALUES[0]!;
  };
  /** Whether what applies to the tool was set for this session only, which the list says. */
  const onlySession = (name: string) => {
    const identity = dependencies.identify(name);
    const applying = rules.current().entries.filter((entry) => entry.rule.type === "tool" && entry.rule.tool === name && toolRuleApplies(entry.rule as StoredToolRule, identity));
    return applying.length > 0 && applying.every((entry) => entry.scope === "session");
  };
  const shownValue = (name: string) => (onlySession(name) ? page.tools.sessionOnly(value(name)) : value(name));
  const names = () => [...new Set([...dependencies.toolNames(), ...rules.current().tools.map((rule) => rule.tool)])].sort();
  /** Not set, or allowed only in an earlier shape: Pi asks about it. */
  const undecided = (name: string) => value(name) === TOOL_VALUES[0] || value(name) === page.toolChangedValue;

  async function tools(): Promise<void> {
    const { look } = dependencies;
    /**
     * The looks at tools' code as the file holds them now, read before each page is shown: which tools can be
     * looked at, how each look stands, and what each result suggests, for the tool as it is or not.
     */
    const looks = async () => {
      if (!look) return { items: [] as Investigation[], entries: [] as Investigation[], canLook: new Set<string>(), state: new Map<string, string>(), reason: new Map<string, string>(), found: new Map<string, { recommend?: string; paths: readonly string[]; reads?: readonly string[]; outdated: boolean }>() };
      const investigations = await look.investigations();
      const running = new Set(investigations.running());
      const all = await investigations.list();
      return {
        items: all,
        // Each tool's entry as the file has it: what a choice made by hand is checked against.
        entries: await investigations.all(),
        canLook: new Set((await lookable(look)).map((item) => item.name)),
        state: new Map(all.map((item) => [item.tool, running.has(item.tool) ? "running" : item.reason === "unfinished" ? "unfinished" : item.state])),
        reason: new Map(all.map((item) => [item.tool, item.reason ?? ""])),
        found: new Map(all.flatMap((item) => (item.finding ? [[item.tool, { recommend: item.finding.recommend, paths: item.finding.pathFields, reads: item.finding.readFields, outdated: !current(item, look.identify) }] as const] : []))),
      };
    };
    type Looks = Awaited<ReturnType<typeof looks>>;
    /**
     * When and why the last look at a tool failed, while it is the last and the user has not decided about the tool
     * since: its row says only that it failed, so this is said under the list while the cursor is on the row, and on
     * the tool's page.
     */
    const failedOf = (name: string, now: Looks) => {
      const last = now.items.find((item) => item.tool === name);
      return last?.state === "failed" ? words.failedOn(name, last.ended ?? last.started, words.why(last.reason)) : undefined;
    };
    /** How the looks that read while this page was open ended, newest last, said on the page. */
    const ended: string[] = [];
    let before: Looks["state"] | undefined;
    /** Read for a page about to be shown: a look that ended since the last is said on the page. */
    const read = async () => {
      const now = await looks();
      for (const [tool, state] of now.state) {
        if (before?.get(tool) !== "running" || state === "running") continue;
        const found = now.found.get(tool);
        const reason = now.reason.get(tool) ?? "";
        const line = state === "done" && found ? words.endedHere(tool, found.recommend) : state === "failed" ? words.failedHere(tool, words.why(reason)) : undefined;
        if (line) ended.push(line);
      }
      before = now.state;
      return now;
    };
    /** The rules and tools as a page showed them: what setting a tool from that page is made from. */
    const shownTools = () => ({ entries: rules.current().entries, identity: new Map(names().map((name) => [name, dependencies.identify(name)])) });
    type ShownTools = ReturnType<typeof shownTools>;
    const set = (name: string, picked: string, found: Looks["found"], shown: ShownTools): Change[] => {
      if (picked === page.toolChangedValue) return [];
      const decision = (Object.keys(DECISION) as RuleDecision[]).find((key) => DECISION[key] === picked);
      const existing = shown.entries.filter((entry): entry is RuleEntry & { scope: Scope; rule: Extract<RuleInput, { type: "tool" }> } => entry.rule.type === "tool" && entry.rule.tool === name && removable(entry));
      if (!decision) return existing.map((entry) => ({ kind: "remove", scope: entry.scope, rule: entry.rule }));
      // What is chosen here is for the tool as it was shown. A rule that was for this very tool keeps which of its
      // inputs are paths; one that was for a tool that is now something else gives way to a fresh rule, whole.
      const identity = shown.identity.get(name);
      // Allowed or asked about with a suggestion for the tool as it is, a fresh rule takes the inputs the model found to
      // be file paths, rather than a guess by their names.
      const suggestion = found.get(name);
      const paths = (decision === "allow" || decision === "ask") && suggestion && !suggestion.outdated ? suggestion.paths : undefined;
      const fresh: Extract<RuleInput, { type: "tool" }> = { type: "tool", tool: name, decision, ...(identity ? { source: identity.source, schema: identity.schema, params: identity.params } : {}), ...(paths ? { pathFields: [...paths], ...(suggestion?.reads ? { readFields: [...suggestion.reads] } : {}) } : {}) };
      const forThisTool = (rule: StoredToolRule) => !identity || (rule.source === identity.source && rule.schema === identity.schema);
      if (!existing.length) return [{ kind: "add", scope: "global", rule: fresh }];
      return existing.map((entry) => ({ kind: "add", scope: entry.scope, rule: forThisTool(entry.rule) ? { ...entry.rule, decision } : fresh }));
    };
    /**
     * Rules chosen by hand for tools, as the page showed them and their looks. A tool's rule saved for good is the
     * user's decision about it: what its looks left waits no more. When the entry of a look it ends reads otherwise by
     * then, nothing is done, as when the rules do.
     */
    const choose = async (changes: Change[], now: Looks, seen: Seen): Promise<Acted> => {
      const decided = [...new Set(changes.flatMap((change) => (change.kind === "add" && change.scope !== "session" && change.rule.type === "tool" ? [change.rule.tool] : [])))];
      const investigations = look && decided.length ? await look.investigations() : undefined;
      if (investigations && !investigations.asShown(decided.map((tool) => ({ tool, shown: now.entries.find((item) => item.tool === tool) })))) return "changed";
      const result = await rules.apply(changes, seen.rules);
      if (result.changed) return "changed";
      if (result.saved) investigations?.decidedByHand(decided);
    };
    const keep = (offers: readonly { offered: Offered; decision: RuleDecision }[], seen?: Seen) => store(offers, false, seen);
    // Each tool opens its own choices, with a look at its code apart below them.
    const toolPage = (name: string) => ui.ask(async (seen): Promise<Shown> => {
      const now = await looks();
      const { items: all, canLook, state, found } = now;
      const shown = shownTools();
      const suggestion = found.get(name);
      const usable = suggestion && !suggestion.outdated;
      // Its name, what it says it does, and what applies now with for how long; the choices as the question words them.
      const suggested = suggestion ? words.suggestedHandling(suggestion.recommend, pathInputs({ pathFields: suggestion.paths, readFields: suggestion.reads }), suggestion.outdated) : "";
      const failed = failedOf(name, now);
      const lookAgain = async () => { if (look) await startLook(context, look, name, { watch: true }); };
      return {
        title: page.tools.about(name, look?.tool(name)?.description, shownValue(name), suggested, failed),
        items: TOOL_VALUES.map((choice) => ({ id: `set:${choice}`, label: page.tools.choice(choice), act: () => choose(set(name, choice, found, shown), now, seen) })),
        actions: [
          // A result left for later can be used at once, unless the tool has changed since; seen and acted
          // on while the tool is read again.
          ...(usable && look ? [{ id: "use", label: words.useSuggested(suggestion.recommend), act: () => {
            // The result as the page showed it.
            const item = all.find((other) => other.tool === name);
            return item ? acceptResults(context, look, [item], (offers) => keep(offers, seen)) : "changed";
          } }] : []),
          ...(suggestion && lookPages ? [{ id: "result", label: words.seeResult, opens: true as const, act: async () => { await showResult(context, ui, lookPages, name, keep); } }] : []),
          ...(look && state.get(name) === "running" ? [
            // This one first, the others that read now a Tab away.
            { id: "watch", label: words.watch, opens: true as const, act: async () => {
              const again = await watchLook(context, look, name);
              if (again) await tryAgain(context, look, again);
            } },
            { id: "stop", label: words.stop, act: async () => { (await look.investigations()).stop(name); } },
            { id: "again", label: words.lookAgain, opens: true as const, act: lookAgain },
          ] : look && canLook.has(name) ? [{ id: "again", label: state.has(name) ? words.lookAgain : words.look, opens: true as const, act: lookAgain }] : []),
          back,
        ],
        // Its choices say which it has now, and the cursor starts there.
        cursor: `set:${value(name)}`,
      };
    });
    const width = () => Math.max(0, ...names().map((name) => name.length));
    const stateOf = (name: string, now: Looks) => {
      const found = now.found.get(name);
      // A finished look is said by what it suggests, until that is accepted or dropped.
      return now.state.get(name) !== "running" && found ? words.suggests(found.recommend, found.outdated) : words.state[now.state.get(name) as keyof typeof words.state] ?? "";
    };
    /** What the filter and the counts on the main page know a tool by: one that asks again as it changed is not set. */
    const stateFor = (name: string) => page.tools.choice(undecided(name) ? page.toolDefault : value(name));
    const row = (name: string, now: Looks): Option => ({ id: `name:${name}`, state: stateFor(name), label: page.tools.line(name.padEnd(width()), `${shownValue(name)}${stateOf(name, now)}`), opens: true, description: failedOf(name, now), act: async () => { await toolPage(name); } });
    const namesOf = (rows: readonly Option[]) => rows.map((row) => row.id.slice("name:".length));
    // Two things to do with the ticked tools, shown before any is ticked: change them, on a page of
    // the same choices a tool has alone, or have a model read their code, after one question for them all.
    const several = (now: Looks, seen: Seen, shown = shownTools()): Batch[] => {
      // The ticked tools whose suggestion can be used: there is one, for the tool as it is.
      const usable = (rows: readonly Option[]) => namesOf(rows).filter((name) => { const found = now.found.get(name); return found && !found.outdated; });
      return [
        { id: "change", label: (rows) => page.batch.change(rows.length), act: async (rows) => {
          const labels = TOOL_VALUES.map(page.tools.choice);
          const picked = await ui.ask(() => ({ title: page.batch.changeTitle(namesOf(rows)), items: labels.map((label, place) => ({ id: TOOL_VALUES[place]!, label })) }));
          if (!picked) return [];
          // Each as the list showed it, with the value chosen, as one change.
          const acted = await choose(namesOf(rows).flatMap((name) => set(name, picked, now.found, shown)), now, seen);
          return acted === "changed" ? "changed" : rows.map((row) => row.id);
        } },
        ...(look && lookPages ? [
          // Each as it suggests, after one window; with none to use it cannot be used, and says why.
          // Only the tools decided lose their tick; one left, or not saved, keeps it.
          { id: "use", label: (rows: readonly Option[]) => words.useSelected(usable(rows).length), unusable: (rows: readonly Option[]) => (usable(rows).length ? undefined : words.noneToUse), act: async (rows: readonly Option[]) => {
            const using = usable(rows).sort();
            const decided = await decideResults(context, ui, lookPages, using, keep);
            return rows.filter((row) => decided.includes(row.id.slice("name:".length))).map((row) => row.id);
          } },
          { id: "look", label: (rows: readonly Option[]) => words.lookSelected(rows.length), act: async (rows: readonly Option[]) => ((await startLooks(context, look, namesOf(rows))) ? rows.map((row) => row.id) : []) },
        ] : []),
      ];
    };
    // A look that starts or ends while the list is open shows in it at once; one that ends with a
    // result is said on the page.
    const live = (update: () => void) => {
      let stop: (() => void) | undefined;
      let closed = false;
      // Listening begins once the looks are loaded; one that ended before then shows as the page is read.
      void look?.investigations().then((investigations) => { if (closed) return; stop = investigations.watch(update); update(); });
      return () => { closed = true; stop?.(); };
    };
    const status = () => ended.slice(-3);
    const title = `${page.tools.title}\n${page.tools.note}`;
    if (!names().length) { await ui.list(() => ({ title, items: [{ id: "nothing", label: page.tools.nothing }] })); return; }
    // One list, the tools not set yet first.
    const notSetFirst = () => [...names().filter(undecided), ...names().filter((name) => !undecided(name))];
    await ui.list(async (seen) => {
      const now = await read();
      return { title, items: notSetFirst().map((name) => row(name, now)), batch: several(now, seen), search: true, filter: TOOL_VALUES.map(page.tools.choice), status: status() };
    }, { live });
  }

  async function sessionGrants(): Promise<void> {
    const describe = (rule: RuleInput) => (rule.type === "directory" ? page.session.directory(rule.path, rule.access) : rule.type === "command" ? page.session.command(rule) : rule.type === "tool" ? page.session.tool(rule.tool) : rule.type === "file" ? page.session.file(rule.path) : "");
    const grant = (id: string) => ui.ask((seen) => {
      const entry = entryNow(id);
      return entry && { title: describe(entry.rule), actions: [{ id: "remove", label: page.remove, removes: true, act: () => apply({ kind: "remove", scope: "session", rule: entry.rule }, seen) }, back] };
    });
    const level = () => ui.ask((seen) => {
      const now = rules.current().sessionLevel;
      return now && { title: page.session.useSaved, actions: [{ id: "yes", label: page.yes, removes: true, act: () => apply({ kind: "reset-level" }, seen) }, back] };
    });
    await ui.list((seen) => {
      const snapshot = rules.current();
      const shown = shownRules();
      const granted = snapshot.entries.filter((entry) => entry.scope === "session");
      // Allowed by a question in place of a rule: not rules, taken back with the rest.
      const folders = dependencies.sandbox?.state().folders === true;
      const sandboxOn = dependencies.sandbox?.state().forSession === true;
      const forgetFolders = async () => { if (folders || sandboxOn) await dependencies.sandbox?.forget?.(); };
      const something = granted.length || snapshot.sessionLevel || folders || sandboxOn;
      return {
        title: page.session.title,
        items: [
          ...(snapshot.sessionLevel ? [{ id: "level", label: page.session.level(snapshot.sessionLevel), opens: true as const, act: async () => { await level(); } }] : []),
          ...granted.map((entry) => ({ id: idOf(entry), label: describe(entry.rule), opens: true as const, act: async () => { await grant(idOf(entry)); }, remove: () => apply({ kind: "remove", scope: "session", rule: entry.rule }, seen) })),
          ...(folders ? [{ id: "folders", label: page.session.folders, remove: forgetFolders }] : []),
          ...(sandboxOn ? [{ id: "sandbox", label: page.session.sandbox, remove: forgetFolders }] : []),
          ...(something ? [] : [{ id: "nothing", label: page.session.nothing }]),
        ],
        // What the page shows is what is forgotten: one granted by another window meanwhile stays.
        actions: something ? [{ id: "forget", label: page.session.forgetAll, removes: true, act: async () => { await forgetFolders(); return apply([
          ...granted.map((entry) => ({ kind: "remove" as const, scope: "session" as const, rule: entry.rule })), ...(snapshot.sessionLevel ? [{ kind: "reset-level" as const }] : []),
        ], seen); } }] : [],
        batch: [{ id: "take-back", removes: true, label: (rows) => page.batch.remove(rows.length), act: async (rows) => {
          if (rows.some((row) => row.id === "folders" || row.id === "sandbox")) await forgetFolders();
          const changes: Change[] = rows.flatMap((row): Change[] => {
            if (row.id === "level") return [{ kind: "reset-level" }];
            const entry = shown.get(row.id);
            return entry ? [{ kind: "remove", scope: "session", rule: entry.rule }] : [];
          });
          return (await apply(changes, seen)) === "changed" ? "changed" : rows.map((row) => row.id);
        } }],
      };
    });
  }

  async function recent(): Promise<void> {
    /** Each decision by what it is: its time, session, tool and summary, and among any that share all of these, which one it is. */
    const keyed = (latest: readonly AuditEntry[]) => {
      const seenBefore = new Map<string, number>();
      return [...latest].reverse().map((entry) => {
        const what = entry.id ?? JSON.stringify([entry.time, entry.session ?? null, entry.tool, entry.summary]);
        const nth = (seenBefore.get(what) ?? 0) + 1;
        seenBefore.set(what, nth);
        return { entry, key: `${what}#${nth}` };
      });
    };
    // The rule is the one the question offered, for the tool it was about. For a tool that is something else by now it would do nothing, so it is not offered.
    // An entry from the file keeps the rules the question offered that hold no argument of the call; the first is the one it suggested.
    // A line of several commands offers all of them at once, as its question did.
    const offeredBy = (entry: AuditEntry) => ((entry.offered?.length ? entry.offered : entry.suggestion ? [entry.suggestion] : []) as Offered[]).filter((item) => stillFor(item, dependencies.identify) && !(item.kind === "command" && idle(item)));
    const decision = (key: string) => ui.ask(async (seen) => {
      const found = keyed(await log.latest(30)).find((item) => item.key === key)?.entry;
      if (!found) return undefined;
      const offered = offeredBy(found);
      const remember = offered.length > 1 ? page.log.alwaysAllowAll(offered) : offered[0] ? page.log.alwaysAllow(offered[0]) : undefined;
      // A protected file Pi did not open: it can be let in from here, as on its page.
      const secret = found.reason === "secret-path" ? found.paths?.map((path) => path.slice(path.indexOf(":") + 1))[0] : undefined;
      const root = dependencies.projectRoot();
      const openAnyway = secret && !keptClosed(secret, rules.current().rules, dependencies.home) ? (secret.startsWith(`${root}/`) ? page.log.openInProject(secret.slice(root.length + 1)) : page.log.openAnyway(fromHome(secret, dependencies.home))) : undefined;
      return {
        // When, what happened and how it was decided first; then the call, and why it was asked.
        title: [page.log.headline(found), found.summary, page.log.why(found.reason), found.result ? page.log.ran(found.result, dependencies.home) : ""].filter(Boolean).join("\n\n"),
        actions: [
          ...(remember ? [{ id: "remember", label: remember, act: async (): Promise<Acted> => {
            // All of them as one change, from what the page showed; for a tool that is something else by now, none.
            const other = offered.find((suggestion) => !stillFor(suggestion, dependencies.identify));
            if (other) return void context.ui.notify(page.toolChanged(other.kind === "tool" ? other.tool : ""), "warning");
            const result = await rules.apply(offered.map((suggestion) => { const rule = ruleOf(suggestion, "allow"); return { kind: "add" as const, scope: rule.type === "command" ? "project" as const : "global" as const, rule }; }), seen.rules);
            if (result.changed) return "changed";
            if (!result.saved) return void notSaved();
            context.ui.notify(offered.length > 1 ? page.log.allSaved : page.log.remembered(offered[0]!, isCommand(offered[0]!)));
          } }] : []),
          ...(secret && openAnyway ? [{ id: "open", label: openAnyway, opens: true as const, act: () => openFile(secret) }] : []),
          back,
        ],
      };
    });
    // From the log file, so a new session shows what earlier ones decided; read again before each showing.
    await ui.list(async () => {
      const latest = keyed(await log.latest(30));
      return {
        title: latest.length ? page.log.title : `${page.log.title}\n\n${page.log.nothing}`,
        items: latest.map(({ entry, key }, index) => ({ id: key, label: page.log.line(entry, Date.now(), index > 0 && page.log.sameDay(latest[index - 1]!.entry.time, entry.time)), opens: true as const, act: async () => { await decision(key); } })),
        // In the terminal `/` opens a search of the list.
        search: true, style: page.log.style,
      };
    });
  }

  const doors: Record<string, () => Promise<unknown>> = {
    directories, protected: protectedPaths, commands, tools, session: sessionGrants, log: recent,
    delegate: () => openDelegate(context as unknown as DelegateContext, ui, { rules, spent: dependencies.delegateSpent ?? (() => ({ asked: 0, reused: 0, failed: 0, cost: 0 })), notSaved: page.settingNotSaved }),
    diagnostics: () => (dependencies.diagnostics ? openDiagnostics(context, ui, dependencies.diagnostics, dependencies.home) : Promise.resolve()),
    export: () => (dependencies.diagnostics ? openExport(context, ui, dependencies.diagnostics, dependencies.home) : Promise.resolve()),
    sandbox: () => (dependencies.sandbox ? openSandbox(context, ui, dependencies.sandbox) : Promise.resolve()),
    // The modes in their order, each with what it does, the cursor on the one in use. A change that
    // cannot be saved is said here, since the page's own lines were drawn before.
    level: () => ui.ask((seen) => ({
      title: text.setup.levelTitle,
      items: LEVEL_CHOICES.map((choice) => ({ id: choice.level, label: page.levelChoice(choice, choice.level === rules.current().savedLevel), description: choice.help, ...(choice.level === rules.current().savedLevel ? {} : { act: async (): Promise<Acted> => {
        if (choice.level === "pass" && !(await confirmPass(ui, sandboxedInPass(dependencies.sandbox)))) return;
        const result = await rules.apply({ kind: "level", level: choice.level }, seen.rules);
        if (result.changed) return "changed";
        if (!result.saved) notSaved(page.settingNotSaved);
      } }) })),
      cursor: rules.current().savedLevel,
    })),
  };
  /**
   * While the saved settings cannot be used, the pages offer what makes them usable again, and nothing else:
   * the backup, or the defaults. A newer format is neither written nor taken back; the page says to use a matching
   * version. Resolves to whether the settings can be used now.
   */
  async function recovery(): Promise<boolean> {
    const words = text.settings;
    const done = (worked: boolean) => context.ui.notify(worked ? words.recovered : words.notRecovered, worked ? "info" : "warning");
    await ui.ask(() => {
      const why = rules.current().paused;
      if (!why) return undefined;
      return {
        title: `${words.pageTitle}\n\n${words.paused(why)}`,
        actions: [
          ...(why !== "newer" && rules.backupUsable() ? [{ id: "backup", label: words.restore, description: words.restoreHelp, again: true as const, act: () => done(rules.recover("backup")) }] : []),
          ...(why !== "newer" ? [{ id: "again", label: words.startAgain, description: words.startAgainHelp, again: true as const, act: async () => {
            if (await ui.ask(() => ({ title: words.startAgainSure, actions: [{ id: "yes", label: page.yes }, { id: "no", label: page.no }] })) === "yes") done(rules.recover("again"));
          } }] : []),
          { id: "close", label: page.close },
        ],
      };
    });
    return !rules.current().paused;
  }
  if (!await recovery()) return;
  if (start === "round") { if (lookPages) await decideRound(context, ui, lookPages, (offers, seen) => store(offers, false, seen)); return; }
  if (start) { await rules.checkStale(true); return void await doors[start]!(); }

  await ui.list(async (seen) => {
    const snapshot = rules.current();
    const count = (type: RuleInput["type"], scopes?: RuleEntry["scope"][]) => snapshot.entries.filter((entry) => entry.rule.type === type && (!scopes || scopes.includes(entry.scope))).length;
    // The tools as their page lists them: decided for good, for this session only, and not decided, which includes an
    // allow given to an earlier shape of the tool.
    const listed = names();
    const notDecided = listed.filter(undecided).length;
    const forSession = listed.filter((name) => !undecided(name) && onlySession(name)).length;
    // What a model suggested after reading a tool's code and the user has not decided yet, said on the tools' row.
    // Only for tools Pi has now, as the tools' page lists them.
    const suggested = dependencies.look ? (await results(dependencies.look)).filter((item) => dependencies.toolNames().includes(item.tool)).length : 0;
    const lost = log.summary().lost;
    // The last seven days: a count that reads 0 every morning would look like nothing had been kept.
    const decidedThisWeek = await log.countSince(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
    const header = [
      ...(snapshot.paused ? [text.settings.paused(snapshot.paused)] : []),
      ...(snapshot.sessionLevel ? [page.sessionLevelNote(snapshot.sessionLevel)] : []),
      ...(snapshot.saveError ? [page.saveError(snapshot.saveError)] : []),
      ...(snapshot.readError ? [page.readError] : []),
      ...(lost ? [page.logLost(lost)] : []),
    ];
    const sandbox = dependencies.sandbox;
    const diagnostics = dependencies.diagnostics?.state();
    // A page that hands something to the editor leaves the pages, so the editor is what the user sees next.
    const door = (id: string, label: string, value: string, description: string, group?: string): Option => ({ id, label, value, description, opens: true, ...(group ? { group } : {}), act: async (): Promise<Acted> => ((await doors[id]!()) === "leave" ? "leave" : undefined) });
    return {
      title: [page.title, ...header].join("\n"),
      items: [
        // How Pi decides, what it can use, what happened: the three questions the page answers.
        door("level", page.rows.level, levelLabel(snapshot.savedLevel), page.rows.levelHelp, page.groups.decides),
        ...(!sandbox ? [] : [door("sandbox", page.rows.sandbox, !sandbox.state().available ? page.rows.sandboxUnavailable
          : sandbox.settings().enabled && sandbox.passing?.() ? page.rows.sandboxPassing : page.rows.sandboxValues[sandbox.settings().enabled ? 1 : 0]!, page.rows.sandboxHelp)]),
        door("delegate", page.rows.delegate, snapshot.delegate.answering ? page.rows.delegateValues.on : snapshot.delegate.changed ? page.rows.delegateChanged : page.rows.delegateValues.off, page.rows.delegateHelp),
        door("directories", page.rows.directories, `${count("directory")}`, page.rows.directoriesHelp, page.groups.uses),
        door("commands", page.rows.commands, `${count("command")}`, page.rows.commandsHelp),
        door("tools", page.rows.tools, page.rows.toolsValue(listed.length, listed.length - notDecided - forSession, forSession, notDecided, suggested), page.rows.toolsHelp),
        door("protected", page.rows.protected, page.rows.protectedValue(count("secret", OWN) + count("exception", OWN), count("secret", ["built-in"]) + count("exception", ["built-in"])), page.rows.protectedHelp),
        door("log", page.rows.log, page.rows.logValue(decidedThisWeek), page.rows.logHelp, page.groups.happened),
        door("session", page.rows.session, `${snapshot.entries.filter((entry) => entry.scope === "session").length + (sandbox?.state().folders ? 1 : 0) + (sandbox?.state().forSession ? 1 : 0)}`, page.rows.sessionHelp),
        ...(diagnostics ? [door("diagnostics", text.diagnostics.row, text.diagnostics.value(diagnostics.on, diagnostics.bytes, diagnostics.paused), text.diagnostics.rowHelp)] : []),
      ],
    };
  }, { main: true });
}
