/**
 * The decision core: `evaluate(call, rules, env, tool)` is a pure function of its
 * arguments.
 */
import { DEFAULT_ASSIGNABLE, neverAssignable, transparentAssignment } from "./variables.ts";
import { allowIds, analyzeCommand, changesShell, gitOptions, matchCommandRules, matchingRules, PATH_STATE, readings, strongestRule, runnerOf, rawTextIsDangerous, scriptAtStart, ruledByFolder, suggestPrefix, unknownRunner, unwrapLayers, type CommandAnalysis } from "./commands.ts";
import { PI_FOLDER } from "./defaults.ts";
import { judgedUse, knownUses, need, onlyUser } from "./need.ts";
import { absolutize, contains, writtenPath, expandHome, globBase, isSecret, looksLikePath, onlyBaseline, onlyShared, openedByPi, pathFact, protection, resolveAbsolute, resolvePath, zoned, zoneOf } from "./paths.ts";
import { markWords, parseShell, unmark, type ParsedShell, type SimpleCommand } from "./shell.ts";
import { passingViewsOf, refusedBelow, searchPlan, searchRules } from "./search.ts";
import { toolPaths } from "./tools.ts";
import { onceOnly, type Access, type CommandRule, type Decision, type DecisionKind, type Environment, type Facts, type PathFact, type Reason, type RuleDecision, type Rules, type Said, type Suggestion, type ToolCall, type ToolInfo, type Zone } from "./types.ts";

export type * from "./types.ts";
export { onceOnly } from "./types.ts";
export { DEFAULT_CONFIG_PATHS, DEFAULT_SECRETS, DEFAULT_SECRET_EXCEPTIONS } from "./defaults.ts";
export { DEFAULT_ASSIGNABLE, neverAssignable } from "./variables.ts";
export { UNREADABLE } from "./shell.ts";
export { need, type Holds, type Need } from "./need.ts";
export { searchPlan, searchRules, type SearchPlan } from "./search.ts";

/** Questions the approve-for-me delegate may answer. A line too involved to follow is one. */
const DELEGABLE: ReadonlySet<Reason> = new Set(["no-command-rule", "no-tool-rule", "outside-directories", "readonly-directory", "shared-removal", "network-command", "complex-shell"]);

function decide(_rules: Rules, facts: Facts, kind: DecisionKind, reason: Reason, detail: string, suggestion?: Suggestion): Decision {
  return { kind, reason, detail, facts, suggestion: kind === "ask" ? suggestion : undefined, delegable: kind === "ask" && DELEGABLE.has(reason) && !onlyUser(facts) };
}

/** The decision, naming the user's allow rules that held for the command it is about and did not let it through. */
function overruling(decision: Decision, ids: readonly string[]): Decision {
  const all = [...new Set([...(decision.overruled ?? []), ...ids])];
  return all.length ? { ...decision, overruled: all } : decision;
}

/** The allow, naming the user's allow rules that held for a command of it. */
function allowing(decision: Decision, ids: readonly string[]): Decision {
  const all = [...new Set([...(decision.allowedBy ?? []), ...ids])];
  return all.length ? { ...decision, allowedBy: all } : decision;
}

/**
 * Strict never prompts: the question left once the whole call is judged becomes a refusal, with its reason. Only here:
 * a question turned into a refusal earlier could not be told from a real one where a runner's command is judged (an exact
 * allow of `rtk make build` was refused at strict). What a question offers, and who may answer it, go with it.
 */
function strictly(rules: Rules, decision: Decision): Decision {
  if (rules.level !== "strict" || (decision.kind !== "ask" && decision.kind !== "confirm")) return decision;
  const { unlisted: _unlisted, ...facts } = decision.facts;
  return { kind: "deny", reason: decision.reason, detail: decision.detail, facts, suggestion: undefined, delegable: false, ...(decision.overruled ? { overruled: decision.overruled } : {}), ...(decision.says ? { says: decision.says } : {}) };
}

const dirname = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/** The first path that the configured directories do not cover for its access, if any. */
function uncovered(paths: readonly PathFact[], facts: Facts): PathFact | undefined {
  return paths.find(isUncovered(facts));
}
// A removal in a folder only the built-in shared rules hold (/tmp) is not covered by them.
const isUncovered = (facts: Facts) => (path: PathFact) => need(path, facts).what === "folder" || (path.removes === true && path.shared === true);
/** A path that is removed, with whether only built-in shared folders hold it. */
function removing(fact: PathFact, cwd: string, rules: Rules, env: Environment, follows = false, spelledCwd = cwd): PathFact {
  // What `rm` removes is the name, also when it is a link: that name is the path, not where it leads. With a final
  // slash or dot the link is followed: `rm -rf link/` empties what it leads to, and the link stays.
  const named = absolutize(fact.raw, cwd, env);
  const folder = resolveAbsolute(dirname(named), env);
  const followed = follows || /(?:\/|(?:^|\/)\.\.?)$/.test(fact.raw);
  // The name goes under the folder as resolved, the root too: `named` may still hold a `..` (`../../x`, `/tmp/../x`).
  const place = followed ? fact.resolved : `${folder === "/" ? "" : folder}${named.slice(named.lastIndexOf("/"))}`;
  const at = zoned(place, "write", rules, env, writtenPath(fact.raw, spelledCwd, env));
  const shared = at.zone === "trusted" && (!at.config || at.agreed) && onlyShared(place, rules, env) ? { shared: true as const } : {};
  // Followed, it is only ever stricter: what the target is (a secret, protected configuration) still holds.
  const { config: _config, agreed: _agreed, ...unlinked } = fact;
  return { ...(followed ? fact : unlinked), ...(followed ? (fact.zone === "trusted" && !fact.config ? at : {}) : { resolved: place, ...at }), removes: true, ...shared };
}
/**
 * The directory to remember for a path: the one that is needed. A listed directory is itself; a file,
 * listed or not, stands for the directory it is in (field issue 4c). The root, home, or a directory that
 * holds home is never offered.
 */
function directoryFor(path: PathFact, rules: Rules, env: Environment): Suggestion | undefined {
  const use = judgedUse(path, env.sandboxHolds);
  // A built-in shared folder is not offered: a rule for all of it would open what the built-in rule keeps closed.
  if (onlyShared(path.resolved, rules, env)) return undefined;
  const directory = path.access === "list" && env.isDirectory?.(path.resolved) !== false ? path.resolved : dirname(path.resolved);
  const holds = (place: string) => contains(directory, place);
  if (holds(env.home) || holds(resolveAbsolute(env.home, env))) return undefined;
  // Nor is all of Pi's own folder, for one path in it: a rule for it would open what can hold a key, other projects'
  // conversations and the log. The path alone is.
  const all = holds(resolveAbsolute(expandHome(rules.pi?.folder ?? PI_FOLDER, env.home), env));
  return { kind: "directory", path: all ? path.resolved : directory, access: use === "write" || use === "unknown" ? "read-and-change" : "read-only" };
}

function pathQuestion(rules: Rules, facts: Facts, path: PathFact, env: Environment): Decision {
  const reason = pathReason(path);
  // Removing in /tmp is asked about each time: remembering /tmp would make every removal there silent.
  if (reason === "shared-removal") return decide(rules, facts, "ask", reason, `removes in a shared temporary folder: ${path.resolved}`);
  return decide(rules, facts, "ask", reason, `${reason === "readonly-directory" ? "write inside a read-only directory" : "outside the configured directories"}: ${path.resolved}`, directoryFor(path, rules, env));
}
/** Why a path that is not covered (`isUncovered`) is asked about. One that possibly holds a secret, or is in a blocked folder, is a guess here: a certain one is refused. */
const pathReason = (path: PathFact): Reason => (path.removes && path.shared ? "shared-removal" : path.zone === "readonly" ? "readonly-directory" : path.zone === "outside" ? "outside-directories" : "secret-guess");

/**
 * What a path that hits a protected file or a refused directory leads to. The one place that decides it,
 * for tools and for commands:
 *
 *                      certain    a guess, in a tool's input    a guess, in a command's words
 *   protected file     refuse     ask                           refuse
 *   refused directory  refuse     ask                           ask
 *
 * A guess is a word taken for a path because of how it looks (`PathFact.guessed`). A refusal has no way
 * round it, so it needs more than a guess; except that in a command the names of protected files are
 * refused all the same: they are few, seldom mean anything else there, and being wrong about them costs most.
 */
function stops(paths: readonly PathFact[], origin: "tool" | "command"): { secret?: PathFact; refused?: PathFact; guess?: PathFact } {
  const certain = (path: PathFact) => !path.guessed || (origin === "command" && path.zone === "secret");
  return {
    secret: paths.find((path) => path.zone === "secret" && certain(path)),
    refused: paths.find((path) => path.zone === "refused" && certain(path)),
    guess: paths.find((path) => (path.zone === "secret" || path.zone === "refused") && !certain(path)),
  };
}

/**
 * `offered`: collects the rules the user may choose instead. A question asked only because of names
 * outside the assignment whitelist keeps them in `facts.unlisted`: only when the same line, with those names on
 * the list, would be let through, and only for names that can go on it.
 */
function evaluateShell(command: string, rules: Rules, env: Environment, offered: Suggestion[] = []): Decision {
  const decision = judgeWithRunners(command, rules, env, offered);
  const names = decision.facts.unlisted;
  if (!names) return decision;
  const listable = decision.kind === "ask" && names.every((name) => !neverAssignable(name));
  if (!listable || judgeWithRunners(command, { ...rules, assignable: [...(rules.assignable ?? DEFAULT_ASSIGNABLE), ...names] }, env, []).kind !== "allow") delete decision.facts.unlisted;
  return decision;
}

/** A runner's command, as found in the line: the runner's words, and what it runs as the command it was read as. */
interface RunnerCall {
  words: readonly string[]; runner: readonly string[]; inner: SimpleCommand; cwd: string;
  /** The line has a command that may move the directory unseen: what the runner runs inherits it. */
  moved: boolean;
  /** Found by `unknownRunner`, not on the list of runners: only what the command inside adds beyond an unknown program counts. */
  unknown?: true;
  /** The ids of the user's allow rules that hold for the runner's own command (`Analysed.allows`). */
  allows: readonly string[];
}
const startsWith = (words: readonly string[], start: readonly string[]) => start.every((word, index) => words[index] === word);
/** One need per directory, for changing if any part needs that; the rest once each. */
function combineNeeds(needs: readonly Suggestion[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const item of needs) {
    const at = out.findIndex((other) => (item.kind === "directory" && other.kind === "directory" ? other.path === item.path : JSON.stringify(other) === JSON.stringify(item)));
    if (at === -1) out.push(item); else if (item.kind === "directory" && item.access === "read-and-change") out[at] = item;
  }
  return out;
}
const STRICTNESS: Record<Decision["kind"], number> = { allow: 0, ask: 1, confirm: 2, deny: 3 };
/**
 * What an exact allow of the whole line settles in what a runner runs, judged there with it (`allowedExactly`): a question, unless it is about protected
 * configuration (before any allow of a command) or can be answered only once; never a
 * refusal or a dangerous command. `fixedProtections` puts these before an exact allow of a line without runners, and the
 * user's ask rule too; inside a runner an exact allow of the line settles that ask rule.
 * It sees one command's question before any runner's is merged into it, so its own reason is all there is to read.
 */
const EXACT_ALLOW_YIELDS: ReadonlySet<Reason> = new Set(["protected-config"]);
function settledByExactAllow(decision: Decision): boolean {
  return decision.kind === "ask" && !decision.once && !EXACT_ALLOW_YIELDS.has(decision.reason);
}
/** Whether a path is a change of protected configuration, as the call was judged. */
const isChange = (facts: Facts) => (path: PathFact) => need(path, facts).what === "change";
/**
 * A question about protected configuration. One about a folder on the way to it (`.git`), which no pattern names, is
 * answered once: remembering the folder would let it be replaced whole again, and with it what is protected inside.
 */
function configQuestion(rules: Rules, facts: Facts, config: PathFact, env: Environment): Decision {
  const decision = decide(rules, facts, "ask", "protected-config", `protected configuration: ${config.resolved}`);
  return facts.paths.some((path) => path.config === "container" && isChange(facts)(path)) ? onceOnly(decision) : decision;
}
/** Reasons that say a rule of the user's asks or refuses. */
const USER_RULE_REASONS: ReadonlySet<Reason> = new Set(["user-ask-rule", "user-deny-rule", "deny-rule-guess"]);
/** Questions that say less than a guessed refusal inside a runner does: it takes their place. */
const GIVES_WAY: ReadonlySet<Decision["reason"]> = new Set(["no-command-rule", "protected-use", "outside-directories", "readonly-directory"]);
/** The decision, remembering `needs` in place of what it offered; one answered once only has nothing to remember. */
function needing(decision: Decision, needs: readonly Suggestion[]): Decision {
  if (decision.once) return decision;
  const { suggestion: _suggestion, more: _more, ...rest } = decision;
  return { ...rest, ...(needs[0] ? { suggestion: needs[0] } : {}), ...(needs.length > 1 ? { more: needs.slice(1) } : {}) };
}

/**
 * The line, and the command inside each runner judged with every entry the line itself has (wrappers, shells,
 * assignments, every kind of rule, runners inside it), as it was read: never written out again. The
 * strictest wins and what the command inside allows never lets the line through; where both ask, one answer
 * remembers everything the line needs.
 */
function judgeWithRunners(command: string, rules: Rules, env: Environment, offered: Suggestion[]): Decision {
  return judgeParts(command, rules, env, offered).decision;
}

/**
 * What one part of a line does: certain (the line's own commands, what a listed runner runs), or what an unknown program
 * runs, at any depth below it (a guess). A guess is the line's only where it is why the line is asked or refused: `kind`,
 * what it was judged where it was guessed, is as strict as the outcome, which each level knows only of itself. So no
 * level merges a guess for the one above it: each passes its parts up, and only those of its own outcome.
 */
interface Part { readonly facts: Facts; readonly kind?: Decision["kind"] }

function judgeParts(command: string, rules: Rules, env: Environment, offered: Suggestion[], parsed?: ParsedShell, moved = false, allowedExactly?: readonly string[]): { decision: Decision; parts: Part[] } {
  const runners: RunnerCall[] = [];
  let decision = judgeShell(command, rules, env, offered, runners, parsed, moved);
  // Inside a runner of a line the user allowed exactly, what that allow settles is settled here too; the text is not
  // matched again.
  if (allowedExactly && settledByExactAllow(decision)) decision = allowing(decide(rules, decision.facts, "allow", "user-allow-rule", "an exact rule allows the line this runs in"), allowedExactly);
  // What the whole call does, whichever part's decision is chosen (`Part`).
  const parts: Part[] = [{ facts: decision.facts }];
  // An exact rule for the whole line is the user's word for it, also for what its runners run, as far as
  // `settledByExactAllow` goes. It names a line as written, never a runner's command.
  const exactRules = rules.commands.filter((rule) => rule.exact !== undefined && rule.decision === "allow" && rule.exact.trim() === command.trim());
  const exactly = allowedExactly ?? (parsed === undefined && decision.kind === "allow" && exactRules.length ? allowIds(exactRules) : undefined);
  // The user's allow rules that held for the runners' lines and what they ran, when the line is let through.
  const allowedBy = [...(decision.allowedBy ?? [])];
  const says = [...(decision.says ?? [])];
  for (const run of runners) {
    // A rule the user saved for the runner's line (`rtk curl`, as the question offered) holds for what it runs (`curl`);
    // one for the runner alone (`rtk`) does not.
    const carried = rules.commands.filter((rule) => rule.decision === "allow" && rule.prefix !== undefined && rule.prefix.length > run.runner.length
      && rule.prefix.every((word, index) => run.words[index] === word)).map((rule) => ({ ...rule, prefix: rule.prefix!.slice(run.runner.length) }));
    const { decision: judged, parts: below } = judgeParts(run.inner.text, carried.length ? { ...rules, commands: [...rules.commands, ...carried] } : rules, { ...env, cwd: run.cwd, start: env.start ?? env.cwd }, [], { commands: [run.inner] }, run.moved, exactly);
    // An unknown program is asked about already; that what it runs has no rule either adds nothing, and a second offer
    // for each argument would make the question come back (`killall node`).
    if (run.unknown && judged.kind === "ask" && [judged.reason, ...(judged.also ?? [])].every((reason) => reason === "no-command-rule")) continue;
    says.push(...(run.unknown ? ifItRuns(judged.says) : judged.says ?? []));
    // That an unknown program runs it is a guess, so a refusal there is a question answered once, never a refusal on a
    // guess: a deny rule says so; a protected file or a blocked folder is a guessed path. Strict refuses
    // it all the same, as it does every question (`strictly`).
    const guessed = run.unknown && judged.kind === "deny";
    const byRule = judged.reason === "user-deny-rule" && !judged.facts.paths.some((path) => path.zone === "refused");
    const asked = guessed ? onceOnly({ ...judged, kind: "ask", reason: byRule ? "deny-rule-guess" : "secret-guess", delegable: false }) : judged;
    // Under an unknown program what it runs is a guess: a rule for that does not count as having let it through.
    if (asked.kind === "allow" && !run.unknown) allowedBy.push(...(asked.allowedBy ?? []));
    // Where the question comes from what the runner runs, the allow rules that held for it: those for what it runs (only
    // when that is certain, not under an unknown program), for the runner's own command, and an exact rule of the line.
    const { overruled: _overruled, ...unblamed } = asked;
    const inner = overruling(unblamed as Decision, [...(run.unknown ? [] : asked.overruled ?? []), ...run.allows, ...(exactly ?? [])]);
    // What is remembered names the runner too (`rtk git push`), or is the whole line.
    const named = combineNeeds([inner.suggestion, ...(inner.more ?? [])].filter((item): item is Suggestion => item !== undefined)
      .map((item): Suggestion => (item.kind === "command" ? { kind: "command", prefix: [...run.runner, ...item.prefix] } : item.kind === "command-exact" ? { kind: "command-exact", text: command } : item)));
    const detail = `inside ${run.runner.join(" ")}: ${inner.detail}`;
    // Under an unknown program all it runs is a guess, also what a listed runner inside it runs; a guess kept below is as
    // strict as what it runs in already.
    for (const part of below) parts.push(run.unknown ? { ...part, kind: inner.kind } : part);
    if (STRICTNESS[inner.kind] > STRICTNESS[decision.kind]) decision = needing({ ...inner, detail }, named);
    // Where the line itself only has no rule or leaves a folder, the guessed refusal is why this is asked, and the question
    // says so, with both lines' paths; any other question about the line (a startup file it writes) keeps its own reason.
    else if (guessed && decision.kind === "ask" && GIVES_WAY.has(decision.reason)) {
      decision = onceOnly({ ...inner, detail, also: [decision.reason, ...(decision.also ?? [])] });
    }
    else if (inner.kind === "ask" && decision.kind === "ask") {
      // A script that is protected configuration needs a rule that names it. That one holds for the runner (`npx tsx`) too,
      // whose own shorter rule is offered only where another command of the line needs it.
      const shorter = (item: Suggestion) => item.kind === "command" && guardedScripts(judged.facts.paths, rules, env).length > 0 && named.some((other) => other.kind === "command" && other.prefix.length > item.prefix.length && startsWith(other.prefix, item.prefix))
        && !runners.some((other) => other !== run && startsWith(other.words, item.prefix));
      const needs = [decision.suggestion, ...(decision.more ?? []), ...named].filter((item): item is Suggestion => item !== undefined && !shorter(item));
      const whole = needs.some((item) => item.kind === "command-exact");
      decision = needing({ ...decision, delegable: decision.delegable && inner.delegable, also: [...(decision.also ?? []), inner.reason, ...(inner.also ?? [])] }, whole ? [{ kind: "command-exact", text: command }] : combineNeeds(needs));
    }
    // A question that can only be answered once stays so, whichever part it came from.
    if (decision.kind === "ask" && (decision.once || (inner.once && inner.kind === "ask"))) decision = onceOnly(decision);
  }
  const kept = parts.filter((part) => part.kind === undefined || part.kind === decision.kind && decision.kind !== "allow");
  if (decision.kind === "allow") decision = allowing(decision, allowedBy);
  else decision = saying(decision, says);
  return { decision: { ...decision, facts: wholeCall(decision.facts, kept.map((part) => part.facts)) }, parts: kept };
}

/**
 * Of a line with runners, each fact is what the whole call does or belongs to the question chosen: a field added to
 * `Facts` must be placed here. Whole-call facts were kept by hand where two decisions met, and each field left out was lost
 * in turn: the paths of what a runner runs (`npx tsx` with a script outside, under a read-only tool set), then
 * whether it reaches the network (the delegate was told `rtk git push` does not).
 */
const WHOLE_CALL: { readonly [K in keyof Facts]-?: ((all: readonly Facts[]) => Facts[K]) | "chosen" } = {
  // The paths of every part, a mark of any kept: a read-only tool set and the sandbox ask by them.
  paths: (all) => allPaths(all.flatMap((facts) => facts.paths)),
  // What a runner starts is started by the call.
  scriptsAsked: (all) => [...new Set(all.flatMap((facts) => facts.scriptsAsked))],
  network: (all) => all.some((facts) => facts.network),
  held: "chosen", tool: "chosen", commands: "chosen", complex: "chosen", unlisted: "chosen", settings: "chosen", script: "chosen",
  mentionsProtected: "chosen", searchGlob: "chosen", refusedBelow: "chosen",
};
function wholeCall(chosen: Facts, all: readonly Facts[]): Facts {
  const facts: Record<string, unknown> = { ...chosen };
  // The chosen decision's facts are among `all` already: the line's, or those of the part that was chosen.
  for (const [key, merge] of Object.entries(WHOLE_CALL)) if (merge !== "chosen") facts[key] = merge(all);
  return facts as unknown as Facts;
}

/** Two facts of one use of one place (`placeKey`) made one: certain if any is; a removal (of a shared folder) if any is. */
function join(same: PathFact, path: PathFact): void {
  if (!path.guessed) delete same.guessed;
  if (path.removes) { same.removes = true; if (path.shared) same.shared = true; }
}

/** The paths, as `addPath` keeps them: one fact per use of a place, in the order first seen. New objects: what the decisions met hold is not changed. */
function allPaths(given: readonly PathFact[]): PathFact[] {
  const paths = new Map<string, PathFact>();
  for (const path of given) {
    const same = paths.get(placeKey(path));
    if (same) join(same, path); else paths.set(placeKey(path), { ...path });
  }
  return [...paths.values()];
}

/** What one command of a line is judged by, once the whole line is read. */
interface Analysed {
  scriptAt: readonly string[];
  scratchScript: boolean; analysis: CommandAnalysis; paths: PathFact[]; words: string[]; redirected: readonly string[]; cwds: readonly string[]; cwdTrusted: boolean; opaque?: string; rule?: "allow" | "ask" | "deny"; heredoc?: boolean; settings?: string[];
  /** The ids of the user's allow rules that hold for this command; none where an ask or deny rule of theirs does too. */
  allows: readonly string[];
  /** The ids of those that would, but do not name the protected file it uses: why it is asked about all the same. */
  short: readonly string[];
}

/** A command line as it is read, command by command: what the steps of `judgeShell` share. */
interface ShellLine {
  command: string;
  rules: Rules;
  env: Environment;
  /** A runner's command, read already: never one an exact rule names, and never a builtin of this shell. */
  given?: ParsedShell;
  /** The rules the user may choose instead. */
  offered: Suggestion[];
  /** The runners found, whose commands are judged on their own once the line is. */
  runners: RunnerCall[];
  facts: Facts;
  /** The directories a command may run in: two after one `cd` that may not have happened, never more. */
  cwds: string[];
  /** Each directory as the line wrote it: `cd ~/.ssh` is still `~/.ssh` when it is a link (see `isSecret`). */
  spelledCwds: Map<string, string>;
  afterChain?: string[];
  previous?: string;
  /** Why the line is too involved to follow: the first reason found. */
  complex?: string;
  /** Names outside the whitelist. Whether they alone make the line asked about is known at the end. */
  unlisted: Set<string>;
  otherwiseOpaque: boolean;
  assignable: readonly string[];
  /** Set once the line touches what `cd` depends on; a later `cd` is then not followed. */
  cdEnvironmentTouched: boolean;
  /**
   * What is not followed is never turned into a fact: after a cd we did not follow, relative paths name no known file;
   * after HOME was changed, neither does `~`.
   */
  cwdUnknown: boolean;
  homeChanged: boolean;
  expansions: Map<string, readonly string[] | undefined>;
  analyses: Analysed[];
  /** Facts written absolute at least once: the only ones that refuse on a line not understood throughout. */
  absolute: WeakSet<PathFact>;
  /**
   * As Claude Code does: a relative or ~ path refuses only on a line understood throughout, with no command that may
   * change the shell (its directory, HOME, CDPATH); anywhere else it is asked about. Real protection of what a command
   * reads is the sandbox's.
   */
  unsettled: boolean;
}

/** One command of the line as it is read: what the steps of `readCommand` share. */
interface CommandReading {
  simple: SimpleCommand;
  analysis: CommandAnalysis;
  /** Why the command is not followed: the first reason found. */
  opaque?: string;
  paths: PathFact[];
  /** One fact per path and access. */
  seen: Map<string, PathFact>;
  /** The facts from the runner's own words and the redirections, which stay when a listed runner's command is judged on its own. */
  own: Set<PathFact>;
  fromOwnWord: boolean;
  /** Which reading of `ls` or `cp` alone names the path being added: macOS's (true), GNU's (false), or none. */
  macos?: boolean;
  /** Of each place, the reading that named it first: a guess is certain once a word of another reading names it too. */
  alone?: Map<string, boolean | undefined>;
}

const spelledIn = (line: ShellLine, cwd: string) => line.spelledCwds.get(cwd) ?? cwd;
function union(line: ShellLine, left: readonly string[], right: readonly string[]): string[] {
  const all = [...new Set([...left, ...right])];
  if (all.length > 2) line.complex ??= "more than one cd that may not have happened";
  return all.slice(0, 2);
}
function expand(line: ShellLine, raw: string, cwd: string): readonly string[] | undefined {
  const pattern = `${absolutize(raw, cwd, line.env)}${/\/\.?$/.test(raw) ? "/" : ""}`;
  if (!line.expansions.has(pattern)) line.expansions.set(pattern, line.env.glob?.(pattern));
  return line.expansions.get(pattern);
}
function offer(line: ShellLine, suggestion: Suggestion): void {
  if (!line.offered.some((item) => JSON.stringify(item) === JSON.stringify(suggestion))) line.offered.push(suggestion);
}

function judgeShell(command: string, rules: Rules, env: Environment, offered: Suggestion[], runners: RunnerCall[] = [], given?: ParsedShell, moved = false): Decision {
  const parsed = given ?? parseShell(command);
  // An exact rule names a line as written; a runner's command (`given`) is never one.
  const exactRules = given ? [] : matchingRules(rules.commands.filter((rule) => rule.exact !== undefined), [], command);
  const exactRule = strongestRule(exactRules.map((rule) => rule.decision));
  const line: ShellLine = {
    command, rules, env, given, offered, runners, facts: { tool: "bash", paths: [], commands: [], scriptsAsked: [], network: false, ...(env.sandboxHolds ? { held: true } : {}) },
    cwds: [env.cwd], spelledCwds: new Map(), previous: ";", complex: parsed.complex, unlisted: new Set(), otherwiseOpaque: false,
    assignable: rules.assignable ?? DEFAULT_ASSIGNABLE, cdEnvironmentTouched: false, cwdUnknown: false, homeChanged: false,
    expansions: new Map(), analyses: [], absolute: new WeakSet(), unsettled: moved || parsed.unsettled === true,
  };
  for (const written of parsed.commands) readCommand(line, written);
  // A runner's command inherits what the line is.
  for (const run of runners) run.moved = line.unsettled;
  readingOnly(line);
  return saying(fixedProtections(line, exactRule, allowIds(exactRules)) ?? covered(line), lineSays(line));
}

/**
 * Pi's own files are open to be read, not to work in. A program that may do more than read does not have their folders to
 * run in, whatever rule lets it run, and a line with a part that cannot be read does not have them at all: that part may
 * write what the others name. Where only names are open, no command has the folder to run in: `git diff` reads it and
 * names no path.
 */
function readingOnly({ rules, env, facts, analyses, complex }: ShellLine): void {
  if (!rules.pi) return;
  const close = (path: PathFact, namesOnly = false) => {
    const open = path.zone === "readonly" && (path.access === "list" || path.access === "read") ? openedByPi(path.resolved, rules, env) : undefined;
    if (open === "list") path.zone = "outside";
    else if (open && !namesOnly) Object.assign(path, { zone: "outside", runs: true });
  };
  if (complex || analyses.some((item) => item.opaque)) return facts.paths.forEach((path) => close(path));
  for (const { analysis, cwds, paths } of analyses) {
    if (analysis.cd !== undefined) for (const path of paths) close(path, true);
    if (analysis.kind === "readonly" || analysis.kind === "file") continue;
    // The `cd` that led there names the folder.
    for (const path of facts.paths) if (cwds.includes(path.resolved)) close(path);
  }
}

/**
 * The words that name protected configuration a command runs, or may run in a sandbox (`judgedUse`); nothing in place of one that names it only from another
 * folder (`cd .git/hooks && ./pre-commit`): a rule for `./pre-commit` would hold for a file of that name anywhere.
 */
const guardedScripts = (paths: readonly PathFact[], rules: Rules, env: Environment): (string | undefined)[] => paths.filter((path) => path.config && judgedUse(path, env.sandboxHolds) === "run")
  .map((path) => (pathFact(path.raw, "run", env.start ?? env.cwd, rules, env).resolved === path.resolved ? unmark(path.raw).text : undefined));

/** The rule to offer for a command. Where it runs protected configuration, one that names the file; the whole line where its words do not. */
function ruleFor(words: readonly string[], whole: boolean, guarded: readonly (string | undefined)[], command: string): Suggestion {
  const prefix = suggestPrefix(words, whole);
  if (guarded.every((word) => word !== undefined && prefix.includes(word))) return { kind: "command", prefix };
  const at = guarded.map((word) => (word === undefined ? -1 : words.indexOf(word)));
  return at.includes(-1) ? { kind: "command-exact", text: command } : { kind: "command", prefix: words.slice(0, Math.max(...at) + 1) };
}

/** Reads one command of the line into its facts and what it is judged by, then follows what it leaves for the next. */
function readCommand(line: ShellLine, written: SimpleCommand): void {
  const { rules, env, facts, cwds } = line;
  const region = written.scope;
  // `timeout 90 pi list` is judged as `pi list`.
  const layers = unwrapLayers(written);
  const simple = layers.at(-1)!;
  const reading: CommandReading = { simple, analysis: analyzeCommand({ ...simple, words: markWords(simple) }), paths: [], seen: new Map(), own: new Set(), fromOwnWord: true };
  reading.opaque = reading.analysis.opaque ?? (reading.analysis.kind === "wrapper" || reading.analysis.kind === "inline-code" ? reading.analysis.kind : undefined);
  if (reading.opaque) line.otherwiseOpaque = true;
  // A heredoc is text for a command that only reads or writes files; for anything else it may be a program.
  if (simple.heredoc && reading.analysis.kind !== "readonly" && reading.analysis.kind !== "file") reading.opaque ??= "a heredoc handed to a program";
  const { paths } = reading;
  const listed = runnerOf(simple.words);
  commandPaths(line, reading, listed);
  refusedNames(line, reading, listed && "runner" in listed ? listed.runner : simple.words, simple.kinds);
  const first = simple.words[0]?.slice(simple.words[0].lastIndexOf("/") + 1);
  // Only a real assignment counts: `NAME=value` in front, or an argument of export and its kin.
  const declares = first !== undefined && /^(?:export|declare|typeset|local|readonly|unset)$/.test(first);
  // `unset` only removes a variable: it makes no program load anything else, so its names are not checked.
  const declared = declares && first !== "unset" ? simple.words.slice(1).filter((word) => !/^[-+]/.test(word)).map((word) => ({ name: word.split("=")[0]!, value: word.includes("=") ? word.slice(word.indexOf("=") + 1) : "" })) : [];
  const pairs = [...simple.assignments.map((name, index) => ({ name, value: simple.values[index] ?? "" })), ...declared];
  const assigned = [...pairs.map((pair) => pair.name), ...(first === "unset" ? simple.words.slice(1).filter((word) => !word.startsWith("-")) : [])];
  // A name outside the whitelist may change which program runs or what it loads: the line is too involved to judge (2).
  const outside = pairs.filter((pair) => !transparentAssignment(pair.name, line.assignable)).map((pair) => pair.name);
  // Only names that are themselves why the command is not followed are named to the user.
  const bySettings = outside.length && reading.opaque === undefined ? outside : undefined;
  if (outside.length) { for (const name of outside) line.unlisted.add(name); reading.opaque ??= `${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} not on the list of variables`; }
  // A folder Pi may change counts, and the built-in read-only baseline; in a read-only folder the user set, or a folder
  // shared with other programs, an unknown command is asked about at relaxed too.
  const cwdTrusted = cwds.every((cwd) => { const at = resolveAbsolute(cwd, env); const zone = zoneOf(at, "read", rules, env); return (zone === "trusted" && !onlyShared(at, rules, env)) || (zone === "readonly" && onlyBaseline(at, rules, env)); });
  const strongest = strongestRule;
  // A rule holds on the command as written and on what each wrapper taken off leaves; the most careful wins.
  const prefixRules = rules.commands.filter((item) => item.prefix !== undefined);
  // `git -C . push` is also `git push` to the rules: a deny holds, and a saved answer settles it.
  const git = simple.kinds[0] === "plain" ? gitOptions(simple.words) : undefined;
  const kept = git && !git.hides && git.keep.length > 1 ? git.keep.map((index) => simple.words[index]!) : undefined;
  const ruled = kept ? [...layers, { words: kept, text: kept.join(" ") }] : layers;
  // To run protected configuration (a hook, a skill's script), an allow has to name the file: one for a program
  // (`python3`, `npx tsx`) or for the scripts of a folder above it does not say so.
  // What a listed runner runs is judged as a line of its own: only the paths of the runner itself count here.
  const guarded = guardedScripts(listed && !("opaque" in listed) ? paths.filter((path) => reading.own.has(path)) : paths, rules, env);
  const reaches = (item: CommandRule) => item.decision !== "allow" || guarded.every((word) => word !== undefined && item.prefix?.includes(word) === true);
  const matching = ruled.filter((layer) => layer.words.length).flatMap((layer) => matchingRules(prefixRules, layer.words, layer.text)), matched = matching.filter(reaches);
  const byPrefix = strongest(matched.map((item) => item.decision));
  // A script is decided by a rule for the directory it really is in, links followed.
  const script = line.cwdUnknown ? undefined : ruledByFolder(simple);
  const scriptAt = script === undefined ? [] : cwds.map((cwd) => resolveAbsolute(resolvePath(unmark(script).text, cwd, env), env));
  if (scriptAt.length === 1) facts.script ??= scriptAt[0];
  // Of the directory rules that hold, the most careful wins, whatever their order.
  const inFolder = script === undefined ? [] : rules.commands.filter((item) => item.scripts !== undefined && scriptAt.every((path) => path.startsWith(`${item.scripts}/`))), scriptRules = inFolder.filter(reaches);
  const byScripts = script === undefined ? undefined : strongest(scriptRules.map((item) => item.decision));
  // The user's allow rules that hold for this command, where no ask or deny rule of theirs does.
  const allows = strongest([byPrefix, byScripts]) === "allow" ? allowIds([...matched, ...scriptRules]) : [];
  const short = allowIds([...matching, ...inFolder].filter((item) => !reaches(item)));
  // A runner is never taken off: the command inside only makes the judgement stricter,
  // by being network, dangerous (found in the analysis), or caught by an ask or deny rule.
  // A runner: the command inside is judged as a line of its own once this line is judged.
  const asked = rules.commands.flatMap((item) => (item.prefix?.length && item.decision !== "allow" ? [item.prefix] : []));
  const unknown = listed || reading.analysis.kind !== "unknown" || reading.analysis.opaque ? undefined : unknownRunner(simple.words, asked);
  const run = listed ?? unknown;
  if (run && "opaque" in run) reading.opaque ??= run.opaque;
  else if (run && !reading.opaque) {
    if (line.cwdUnknown || cwds.length !== 1) reading.opaque ??= "a runner whose directory is not known";
    else {
      // What it runs, as read; the input of the runner's line (a pipe, `<`, a heredoc) reaches it too.
      const words = [...run.inner];
      if (listed) {
        for (let at = paths.length - 1; at >= 0; at--) if (!reading.own.has(paths[at]!)) paths.splice(at, 1);
        reading.analysis = { ...reading.analysis, embedded: reading.analysis.embedded.filter((raw) => run.runner.some((word) => word.includes(unmark(raw).text))) };
      }
      line.runners.push({
        words: simple.words, runner: run.runner, cwd: cwds[0]!, moved: false, allows, ...(unknown ? { unknown: true as const } : {}),
        inner: { words, kinds: simple.kinds.slice(simple.words.length - words.length), assignments: [], values: [], redirects: simple.redirects.filter((redirect) => !redirect.write), piped: simple.piped, ...(simple.heredoc ? { heredoc: true } : {}), next: ";", text: words.join(" ") },
      });
    }
  }
  const { analysis, opaque } = reading;
  const rule = strongest([byPrefix, byScripts]);
  if (!rule && !opaque && analysis.kind === "unknown") {
    // A script in the user's directories, not in a temporary one, may be allowed with its directory; one that is protected
    // configuration (a skill's, a hook) only by itself.
    const folder = scriptAt.length === 1 ? scriptAt[0]!.slice(0, scriptAt[0]!.lastIndexOf("/")) : undefined;
    const inTemporary = (env.temporary ?? []).some((directory) => `${folder}/`.startsWith(`${resolveAbsolute(directory, env)}/`));
    if (folder && !inTemporary && !guarded.length && ["trusted", "readonly"].includes(zoneOf(folder, "run", rules, env))) offer(line, { kind: "scripts", path: folder });
  }
  // `rm -rf` whose every target is certainly inside a temporary directory removes files there, judged as
  // any file change by the directory rules; the temporary directory itself and anything else stay dangerous.
  const split = simple.words.indexOf("--");
  const targets = simple.words.slice(1).filter((word, index) => (split !== -1 && index + 1 > split) || !word.startsWith("-"));
  const temporary = (env.temporary ?? []).map((directory) => `${resolveAbsolute(directory, env)}/`);
  const scratch = analysis.kind === "dangerous" && first === "rm" && !opaque && !line.cwdUnknown && targets.length > 0
    && simple.kinds.slice(1).every((kind) => kind === "plain")
    && targets.every((target) => cwds.every((cwd) => temporary.some((directory) => resolveAbsolute(resolvePath(target, cwd, env), env).startsWith(directory))));
  // Its targets are places written to, also those that do not look like paths (`cpt`).
  if (scratch) for (const target of targets) for (const cwd of cwds) addPath(line, reading, removing(pathFact(target, "write", cwd, rules, env), cwd, rules, env));
  // A script in a temporary folder is anyone's and short-lived: what is remembered of it stays the whole line.
  const head = scriptAtStart(simple.words)?.at(-1);
  const scratchScript = head !== undefined && (line.cwdUnknown || cwds.some((cwd) => temporary.some((directory) => resolveAbsolute(resolvePath(head, cwd, env), env).startsWith(directory))));
  line.analyses.push({ scriptAt, scratchScript, analysis: scratch ? { ...analysis, kind: "file" } : analysis, paths, words: simple.words, redirected: simple.redirects.map((redirect) => redirect.target), cwds, cwdTrusted, opaque, rule, allows, short, ...(written.heredoc ? { heredoc: true } : {}), ...(bySettings ? { settings: bySettings } : {}) });
  facts.paths.push(...paths);
  if (simple.words.length) facts.commands.push({ words: simple.words, text: simple.text });
  if (analysis.kind === "network") facts.network = true;
  followShell(line, written, reading, first, assigned, region);
}

/**
 * Which facts are one: the same place, for the same use, in the same zone and as protected. The last two are part of it: two
 * names of one file through a link may be protected configuration under one and an ordinary file under the other, and a
 * fact that keeps only one of them lets the write through (`tee notes.txt alias.txt`, `alias.txt` protected and a
 * link to `notes.txt`, was allowed). `addPath` and `allPaths` both use it.
 */
const placeKey = (fact: PathFact): string => `${fact.access}\u0000${fact.resolved}\u0000${fact.zone}\u0000${fact.config}`;

/**
 * A glob that ends in a `.` folder (`src/.` from `sr` and a star) is passed on with that `.`, though the listing leaves
 * it out: a copy of it lands in the folder itself, as `.` does.
 */
const finalDot = (glob: string, match: string) => (/\/\.\/*$/.test(glob) ? "." : match);

/** Adds a path the command names. A path named twice, once certainly, is certain; once written absolute or with ~, it is not relative. */
function addPath(line: ShellLine, reading: CommandReading, fact: PathFact, guessed?: boolean, relative = false, home = false): void {
  const key = placeKey(fact);
  const known = reading.seen.get(key);
  const spelled = (target: PathFact) => { if (!relative && !home) line.absolute.add(target); };
  // One fact per path and access: a removal stays one, whichever of the words came first.
  // A word of the other reading of ls or cp naming the same place makes it certain (a place known has its reading kept).
  if (known && reading.alone!.get(key) !== reading.macos) guessed = false;
  if (known) { if (reading.fromOwnWord) reading.own.add(known); join(known, { ...fact, guessed }); spelled(known); return; }
  const kept = guessed ? { ...fact, guessed: true } : fact;
  (reading.alone ??= new Map()).set(key, reading.macos);
  if (reading.fromOwnWord) reading.own.add(kept);
  spelled(kept);
  reading.seen.set(key, kept);
  reading.paths.push(kept);
}

/** Places that stay protected however a path to them is read. */
const staysProtected = (path: PathFact) => path.zone === "secret" || path.zone === "refused" || (path.config !== undefined && path.access !== "list" && path.access !== "read");

/**
 * The paths a command names, in every directory it may run in: its words and its redirections, as written, as a glob's
 * matches, or where a copy lands.
 */
function commandPaths(line: ShellLine, reading: CommandReading, listed: ReturnType<typeof runnerOf>): void {
  const { rules, env } = line;
  const { simple, analysis } = reading;
  // Each word is read once. A listed runner's command is judged on its own below, so of this line only the
  // runner's own words and the redirections stay; every other word belongs to that judgement.
  const ownWords = new Set(listed && "runner" in listed ? listed.runner.map((word) => unmark(word).text) : []);
  const known = ({ raw }: { raw: string }): boolean => {
    const home = raw === "~" || raw.startsWith("~/");
    if (raw.startsWith("~") && !home) { line.complex ??= "a ~ form that is not followed"; return false; }
    if (home && line.homeChanged) { line.complex ??= "HOME is changed on this line"; return false; }
    return !line.cwdUnknown || home || raw.startsWith("/");
  };
  const named = [
    // Each path still carries the kind of the word it was taken from.
    ...analysis.paths.map((path) => ({ access: path.access, guessed: path.guessed, removes: path.removes, into: path.into, macos: path.macos, ...unmark(path.raw) })).filter((path) => path.kind !== "unfollowed")
      .map((path) => ({ raw: path.text, access: path.access, glob: path.kind === "glob", guessed: path.guessed, removes: path.removes, into: path.into, macos: path.macos, ownWord: ownWords.has(path.text),
        // A quoted `~` names a folder called `~` here, for a program this core models; one it does not may expand `~`
        // itself (`unknown`), as ssh does. `~user` is set aside below (`known`), as before.
        literal: path.tilde && path.access !== "unknown" && path.access !== "run" && !line.cwdUnknown })),
    // /dev/null and the shell's own terminal and descriptors touch no file (`> /dev/stderr` is `>&2`), when written literally.
    ...simple.redirects.filter((redirect) => !(!redirect.glob && /^\/dev\/(?:null|stdout|stderr|tty|fd\/\d+)$/.test(redirect.target)) && !redirect.unfollowed)
      .map((redirect) => ({ raw: redirect.target, access: redirect.write ? "write" as const : "read" as const, glob: redirect.glob === true, guessed: undefined, removes: undefined, into: undefined, macos: undefined, ownWord: true, literal: false })),
  ].filter(known);
  for (const cwd of line.cwds) {
    // A match such as `-rf` takes the place of the glob and is read as an option, unless the
    // pattern has a directory in front or comes after `--`.
    const base = absolutize(".", cwd, env);
    const guard = simple.words.indexOf("--");
    simple.words.forEach((word, index) => {
      if (index === 0 || line.cwdUnknown || simple.kinds[index] !== "glob" || /^(?:[/~]|\.\.?\/)/.test(word) || (guard !== -1 && guard < index)) return;
      if (expand(line, word, cwd)?.some((match) => match.startsWith(`${base}/-`))) reading.opaque ??= "a glob match that would be read as an option";
    });
    for (const { raw: written, access, glob, guessed, removes, into, macos, ownWord, literal } of named) {
      reading.fromOwnWord = ownWord;
      reading.macos = macos;
      const raw = literal ? `./${written}` : written;
      // Relative to the directory, or to HOME with ~.
      const home = raw === "~" || raw.startsWith("~/");
      const relative = !raw.startsWith("/") && !home;
      const fact = (word: string) => pathFact(word, access, cwd, rules, env, spelledIn(line, cwd));
      // A copy into a folder lands under the name of what is copied: that is the path that is written. `src/.`, `.` and `/`
      // land in the folder itself (`docs/.`), beside what another source puts there.
      const landed = (into ?? []).flatMap((word) => { const { text, kind } = unmark(word); return kind === "glob" ? (expand(line, text, cwd) ?? []).map((match) => finalDot(text, match)) : kind === "plain" ? [text] : []; })
        .map((word) => word.replace(/\/+$/, "").split("/").pop()!).filter((word) => word !== "..");
      // The folder itself is then not written: the facts are where the files land, so an answer about them holds.
      const put = (path: PathFact, follows = false) => {
        if (landed.length && env.isDirectory?.(path.resolved)) for (const word of landed) addPath(line, reading, fact(`${path.raw.replace(/\/+$/, "")}/${word}`), guessed, relative, home);
        else addPath(line, reading, removes ? removing(path, cwd, rules, env, follows, spelledIn(line, cwd)) : path, guessed, relative, home);
      };
      if (!glob) {
        put(fact(raw));
        // Read as under home too, only for what is protected there: a quoted `~/.ssh/id_rsa` is still refused.
        const atHome = literal ? fact(written) : undefined;
        if (atHome && staysProtected(atHome)) put(atHome);
        continue;
      }
      // A glob is judged by what it expands to. Unmatched, the shell passes it on as a literal name.
      const matches = expand(line, raw, cwd);
      if (matches === undefined) { reading.opaque ??= "a glob that cannot be expanded"; put(fact(globBase(raw)), true); continue; }
      if (matches.length === 0) { put(fact(raw)); continue; }
      for (const match of matches) {
        const resolved = resolveAbsolute(match, env);
        put({ raw: match, resolved, access, ...zoned(resolved, access, rules, env, writtenPath(match.startsWith(`${cwd}/`) ? `${spelledIn(line, cwd)}${match.slice(cwd.length)}` : match, cwd, env)) });
      }
    }
  }
}

/**
 * A word that does not look like a path (`tar cf a.tar vault`) can still name a folder the user refused, for a program
 * that does not say what its words are. A guess: it may as well name something else (`npm run vault`).
 */
function refusedNames(line: ShellLine, reading: CommandReading, words: readonly string[], kinds: SimpleCommand["kinds"]): void {
  const { rules, env } = line;
  const { kind } = reading.analysis;
  const git = /^(?:.*\/)?git$/.test(words[0] ?? "");
  if (line.cwdUnknown || ((kind === "readonly" || kind === "file") && !git) || !rules.directories.some((directory) => directory.access === "blocked")) return;
  // Of a runner only its own words are given: what it runs is judged as a line of its own.
  reading.fromOwnWord = true;
  reading.macos = undefined;
  for (const cwd of line.cwds) words.forEach((word, index) => {
    if (index === 0 || kinds[index] === "unfollowed") return;
    for (const value of readings(word)) {
      if (looksLikePath(value)) continue;
      for (const raw of kinds[index] === "glob" ? expand(line, value, cwd) ?? [] : [unmark(value).text]) {
        const fact = pathFact(raw, "unknown", cwd, rules, env, spelledIn(line, cwd));
        if (fact.zone === "refused") addPath(line, reading, fact, true, true);
      }
    }
  });
}

/** What a command leaves for the commands after it: whether the shell may have changed, HOME, and the directory, followed where it can be. */
function followShell(line: ShellLine, written: SimpleCommand, reading: CommandReading, first: string | undefined, assigned: readonly string[], region: number | undefined): void {
  const { env } = line;
  const { simple, analysis } = reading;
  if (analysis.cd === undefined && assigned.some((name) => /^(?:CDPATH|cdpath|HOME|OLDPWD|PWD)$/.test(name))) line.cdEnvironmentTouched = true;
  if (assigned.includes("HOME")) line.homeChanged = true;
  // A command that may move the directory without being followed: a wrapper not seen through (builtin, eval,
  // source…), or one whose name cannot be read; inside a part not followed, also cd, pushd and popd, found
  // through the same unwrapping as everywhere else (time cd, builtin cd).
  // A builtin that may change the shell (cd, trap, alias, setopt…) counts too, but not a cd at the top of the line, which is followed.
  const unseen = analysis.kind === "wrapper" || simple.kinds[0] === "unfollowed" || written.kinds[0] === "unfollowed";
  const followedCd = region === undefined && analysis.cd !== undefined && !analysis.opaque;
  // So does setting a variable a path depends on (HOME, CDPATH…), anywhere in the line.
  // cd, pushd and popd are left to following the directory: at the top of the line one not followed leaves relative
  // paths unknown already, and inside a part not followed the line is not understood throughout anyway.
  // zsh's chdir is not followed, so it counts here.
  // A runner starts a program, never a builtin of this shell: `uv run read x` changes nothing here.
  const shellChange = line.given === undefined && first !== undefined && !/^(?:cd|pushd|popd)$/.test(first) && changesShell(first, simple.words.slice(1)) && !followedCd;
  if (unseen || assigned.some((name) => PATH_STATE.test(name)) || shellChange) line.unsettled = true;
  // A command inside a part not followed does not take part in following the directory.
  if (region !== undefined) return;
  if (first === "pushd" || first === "popd") { line.complex ??= "pushd and popd are not followed"; line.cwdUnknown = true; }
  if (analysis.cd !== undefined) {
    const target = analysis.cd;
    const bare = !/^(?:[/~]|\.\.?(?:\/|$))/.test(target);
    if (analysis.opaque || line.cdEnvironmentTouched || (env.cdpathSet && bare)) { line.complex ??= "a cd that is not followed"; line.cwdUnknown = true; }
    else {
      const moved = line.cwds.map((cwd) => { const at = resolvePath(target, cwd, env); line.spelledCwds.set(at, writtenPath(target, spelledIn(line, cwd), env)); return at; });
      // `cd x && y`, with the cd itself unconditional: `y` runs in `x` or not at all. Every other
      // cd may have been skipped or have failed, so what follows is judged in both directories.
      const certain = !simple.piped && line.previous === ";" && simple.next === "&&" && line.afterChain === undefined;
      if (certain) { line.afterChain = union(line, line.cwds, moved); line.cwds = moved; }
      else line.cwds = union(line, line.cwds, moved);
    }
  }
  if (line.afterChain && simple.next !== "&&" && simple.next !== "|") { line.cwds = union(line, line.afterChain, line.cwds); line.afterChain = undefined; }
  line.previous = simple.next;
}

/** The fixed protections, which come before anything a rule can say, then the line's own rules and what it cannot be followed in. `undefined` when each command is to be covered on its own. */
function fixedProtections(line: ShellLine, exactRule: RuleDecision | undefined, exactAllows: readonly string[]): Decision | undefined {
  const { command, rules, facts, analyses, complex, unlisted } = line;
  // The command a path belongs to; an exact allow names the whole line, so it holds for every command of it.
  const owner = (path: PathFact) => analyses.find((item) => item.paths.includes(path));
  const blame = (decision: Decision, item: Analysed | undefined): Decision => overruling(decision, [...(item?.allows ?? []), ...(exactRule === "allow" ? exactAllows : [])]);
  const unsure = (path: PathFact) => line.unsettled && !line.absolute.has(path);
  const stop = stops(facts.paths.filter((path) => !unsure(path)), "command");
  stop.guess ??= facts.paths.find((path) => unsure(path) && (path.zone === "secret" || path.zone === "refused"));
  if (stop.secret) return blame(decide(rules, facts, "deny", "secret-path", `protected secret: ${stop.secret.resolved}`), owner(stop.secret));
  if (stop.refused) return decide(rules, facts, "deny", "user-deny-rule", `a refused directory: ${stop.refused.resolved}`);
  if (exactRule === "deny" || analyses.some((item) => item.rule === "deny")) return decide(rules, facts, "deny", "user-deny-rule", "a deny rule matches this command");

  // The fixed protections come before anything a rule can say, also when the text is only partly understood.
  if (complex) facts.complex = complex;
  // Asked about only because of names outside the whitelist: the question may offer to add them (2.1).
  if (unlisted.size && !complex && !line.otherwiseOpaque) facts.unlisted = [...unlisted].sort();
  const risky = analyses.find((item) => item.analysis.kind === "dangerous");
  if (risky) return blame(decide(rules, facts, "confirm", "dangerous-command", risky.words.join(" ")), risky);
  // Dangerous text is looked for where the line is not followed: all of it when it could not be read, else only the
  // parts not followed. A part judged on its own (a removal in a temporary directory) is not counted twice.
  const unfollowed = complex ?? analyses.find((item) => item.opaque)?.opaque;
  // A heredoc's text is not among the words: where a part not followed has one, the whole line is looked at.
  const unread = complex || analyses.some((item) => item.opaque && item.heredoc) ? command : analyses.filter((item) => item.opaque).map((item) => item.words.join(" ")).join(" ; ");
  if (unfollowed && rawTextIsDangerous(unread)) return blame(decide(rules, facts, "confirm", "dangerous-command", `dangerous text in a complex command (${unfollowed})`), undefined);
  const config = facts.paths.find(isChange(facts));
  if (config) return blame(configQuestion(rules, facts, config, line.env), owner(config));
  if (exactRule === "ask" || analyses.some((item) => item.rule === "ask")) return decide(rules, facts, "ask", "user-ask-rule", "an ask rule matches this command");
  // An exact rule does not let through a protected file the line may read: that is asked about each time.
  if (exactRule === "allow" && !(stop.guess && unsure(stop.guess))) return allowing(decide(rules, facts, "allow", "user-allow-rule", "an exact rule allows this command line"), [...exactAllows, ...analyses.flatMap((item) => item.allows)]);
  // A guess is asked about, and the whole line can be allowed like any line that is not followed.
  // A protected file the line may read is asked about each time: nothing is offered to remember.
  if (stop.guess && unsure(stop.guess)) return blame(onceOnly(decide(rules, facts, "ask", "secret-guess", `may name something in a refused directory: ${stop.guess.resolved}`)), owner(stop.guess));
  if (stop.guess) return blame(decide(rules, facts, "ask", "secret-guess", `may name something in a refused directory: ${stop.guess.resolved}`, { kind: "command-exact", text: command }), owner(stop.guess));
  if (complex) return decide(rules, facts, "ask", "complex-shell", complex, { kind: "command-exact", text: command });
  return undefined;
}

/** Whether a command uses a protected file in a way that is not known. Where it certainly runs the file, that is known. */
const unclear = ({ paths, rule }: Analysed, facts: Facts) => rule !== "allow"
  && paths.some((path) => judgedUse(path, facts.held) !== path.access && !paths.some((other) => other.access === "run" && other.resolved === path.resolved));

/**
 * The question with all it has to say: its own reason, then every other, each once with all the uses known of its files.
 * For the words only; nothing is decided by it.
 */
function saying(decision: Decision, says: readonly Said[]): Decision {
  if (decision.kind === "allow" || decision.kind === "deny") return decision;
  const all = new Map<Reason, Set<Access>>([[decision.reason, new Set()]]);
  for (const { reason, uses } of says) all.set(reason, new Set([...(all.get(reason) ?? []), ...uses]));
  return { ...decision, says: [...all].map(([reason, uses]) => ({ reason, uses: [...uses] })) };
}
/** What is said of a command that an unknown program possibly runs: that a file is changed or run there is as unknown as that. */
const ifItRuns = (says: readonly Said[] = []): Said[] => says.map(({ reason, uses }) => ({ reason, uses: uses.map((use) => (use === "write" || use === "run" ? "unknown" : use)) }));
/** What paths give to say: that protected configuration is or may be changed, and what is done where no folder covers it. */
const pathsSay = (paths: readonly PathFact[], facts: Facts): Said[] => paths.flatMap((path): Said[] => (isChange(facts)(path) ? [{ reason: "protected-config", uses: [path.access] }]
  : isUncovered(facts)(path) ? [{ reason: pathReason(path), uses: knownUses(path, facts.held) }] : []));
/**
 * What each command of the line gives to say, and not the way the line was judged: a part that is decided first, or that
 * ends the judgement, hides no other. A dangerous command says only that it is one: what it does with its paths is
 * counted as a change, to be careful, and is not known.
 */
const lineSays = ({ analyses, facts }: ShellLine): Said[] => analyses.filter((item) => item.analysis.kind !== "dangerous").flatMap((item): Said[] => [
  ...(unclear(item, facts) ? [{ reason: "protected-use" as const, uses: [] }] : []), ...pathsSay(item.paths, facts),
  ...(item.analysis.kind === "network" && item.rule !== "allow" ? [{ reason: "network-command" as const, uses: [] }] : [])]);

/** Each command must be covered on its own: by a user rule, or by a built-in default. What is left, one answer settles. */
function covered(line: ShellLine): Decision {
  const { command, rules, env, facts, analyses } = line;
  let allowReason: Reason = "readonly-command";
  let pending: Decision | undefined;
  // Each question names the allow rules that held for its own command.
  let item: Analysed;
  const held = () => [...item.allows, ...item.short];
  const postpone = (decision: Decision) => { pending ??= overruling(decision, held()); };
  // Everything this line still needs, so that one answer can settle the whole line (see `Decision.more`).
  const needed: Suggestion[] = [];
  let whole: Decision | undefined;
  for (item of analyses) {
    const { analysis, paths, words } = item;
    const gap = uncovered(paths, facts);
    // What we cannot see through is covered only by an exact rule, never by a prefix.
    if (item.opaque) {
      if (!whole && item.settings) facts.settings = item.settings;
      postpone(whole ??= overruling(decide(rules, facts, "ask", "complex-shell", `${item.opaque}: ${words.join(" ")}`, { kind: "command-exact", text: command }), held()));
      continue;
    }
    needed.push(...paths.filter((path) => isUncovered(facts)(path) && !(path.removes && path.shared)).map((path) => directoryFor(path, rules, env)).filter((item) => item !== undefined));
    if (item.rule === "allow") {
      // A command rule covers the command; where its redirections write is still a path question.
      if (gap) postpone(pathQuestion(rules, facts, gap, env)); else allowReason = "user-allow-rule";
      continue;
    }
    if (analysis.kind === "readonly" || analysis.kind === "file") {
      if (gap) postpone(pathQuestion(rules, facts, gap, env));
      else if (analysis.kind === "file") allowReason = "inside-directory";
      continue;
    }
    const prefix = ruleFor(words, item.scratchScript, guardedScripts(paths, rules, env), command);
    const needs = () => { needed.push(prefix); facts.scriptsAsked.push(...item.scriptAt); };
    if (analysis.kind === "network") { needs(); postpone(decide(rules, facts, "ask", "network-command", words.join(" "), prefix)); continue; }
    const mentionsSecret = analysis.embedded.some((raw) => isSecret(resolvePath(raw, env.cwd, env), rules, env, writtenPath(raw, env.cwd, env)));
    // Only in the user's folders: what an unknown program does in /tmp, removing included, cannot be told from its name.
    // A redirection is the shell's write, judged already (`npm test > /tmp/x.log`).
    const named = new Set(analysis.paths.map((path) => unmark(path.raw).text));
    const shells = new Set(item.redirected.filter((target) => !named.has(target)));
    const runs = paths.some((path) => need(path, facts).command);
    const simpleEnough = rules.level === "relaxed" && !gap && !runs && item.cwdTrusted && !mentionsSecret && !paths.some((path) => !shells.has(path.raw) && onlyShared(path.resolved, rules, env));
    if (simpleEnough) { allowReason = "relaxed-simple-command"; continue; }
    if (mentionsSecret) { postpone(whole ??= overruling(decide(rules, facts, "ask", "complex-shell", "a protected path is mentioned inside an argument", { kind: "command-exact", text: command }), held())); continue; }
    if (rules.level !== "relaxed" || runs || !item.cwdTrusted) needs();
    // Said before anything else the line needs.
    if (unclear(item, facts)) { if (pending?.reason !== "protected-use") pending = overruling(decide(rules, facts, "ask", "protected-use", words.join(" "), prefix), held()); continue; }
    postpone(gap && rules.level === "relaxed" ? pathQuestion(rules, facts, gap, env) : decide(rules, facts, "ask", "no-command-rule", words.join(" "), prefix));
  }
  if (!pending) return allowing(decide(rules, facts, "allow", allowReason, command), analyses.flatMap((each) => each.allows));
  // A part that is not followed is covered by the whole line only, and the whole line covers the rest.
  if (whole) return whole;
  return rememberingAll(pending, needed);
}

/** The question that came first, remembering everything the line needs: one answer settles the whole line. */
function rememberingAll(pending: Decision, needed: readonly Suggestion[]): Decision {
  if (!pending.suggestion) return pending;
  const same = (left: Suggestion, right: Suggestion) => (left.kind === "directory" && right.kind === "directory" ? left.path === right.path : JSON.stringify(left) === JSON.stringify(right));
  // Reading and changing the same directory is one grant, for changes.
  const all = combineNeeds(needed);
  const first = all.find((item) => same(item, pending.suggestion!)) ?? pending.suggestion;
  const more = all.filter((item) => item !== first);
  return { ...pending, suggestion: first, ...(more.length ? { more } : {}) };
}

/**
 * Pi's own tools that do nothing by themselves: codemode runs a script whose tool calls are each checked
 * on their own, and tool_search only looks up which tools exist. Being registered by Pi is not enough:
 * Pi registers the tools of its MCP support and its PowerShell tool as `builtin` too, and those act.
 */
const ONLY_ARRANGE = new Set(["codemode", "tool_search"]);


/** How far the strings of a tool's input are looked for: past either limit, the input is not looked through. */
export const INPUT_LIMITS = { strings: 10_000, depth: 32 } as const;

/** Every string in a value, in lists and objects at any depth; `undefined` past `INPUT_LIMITS`. */
function stringsIn(value: unknown): string[] | undefined {
  const found: string[] = [];
  const walk = (item: unknown, depth: number): boolean => {
    if (typeof item === "string") { found.push(item); return found.length <= INPUT_LIMITS.strings; }
    if (item === null || typeof item !== "object") return true;
    if (depth >= INPUT_LIMITS.depth) return false;
    for (const child of Array.isArray(item) ? item : Object.values(item)) if (!walk(child, depth + 1)) return false;
    return true;
  };
  return walk(value, 0) ? found : undefined;
}

function evaluateTool(call: ToolCall, rules: Rules, env: Environment, info: ToolInfo | undefined): Decision {
  const resolved = toolPaths(call, info, rules.tools);
  const { rule } = resolved;
  const facts: Facts = {
    tool: resolved.ruleName, commands: [], scriptsAsked: [], network: false,
    paths: resolved.paths.map((path) => ({ ...pathFact(path.raw, path.access, env.cwd, rules, env), ...(path.guessed ? { guessed: true } : {}) })),
  };
  // Any string in the input of another extension's tool, at any depth, may still name a protected file: a guess, however
  // the value is written. An input too large or too deep to look through is asked about as such a guess.
  const values = resolved.builtinFile ? [] : stringsIn(resolved.target);
  for (const value of values ?? []) {
    if (looksLikePath(value) && !/\s/.test(value) && protection(resolvePath(value, env.cwd, env), rules, env, writtenPath(value, env.cwd, env))) {
      const fact = pathFact(value, "read", env.cwd, rules, env);
      if (!facts.paths.some((path) => path.resolved === fact.resolved)) facts.paths.push({ ...fact, guessed: true });
    }
  }

  const stop = stops(facts.paths, "tool");
  if (stop.secret) return decide(rules, facts, "deny", "secret-path", `protected secret: ${stop.secret.resolved}`);
  if (stop.refused) return decide(rules, facts, "deny", "user-deny-rule", `a refused directory: ${stop.refused.resolved}`);
  if (rule?.decision === "deny") return decide(rules, facts, "deny", "user-deny-rule", `a deny rule matches ${resolved.ruleName}`);
  if (stop.guess) return decide(rules, facts, "ask", "secret-guess", `may name a protected secret or something in a refused directory: ${stop.guess.resolved}`);
  if (!values) return decide(rules, facts, "ask", "secret-guess", `an input too large or too deep to look through for protected files`);
  const config = facts.paths.find(isChange(facts));
  if (config) return configQuestion(rules, facts, config, env);
  if (rule?.decision === "ask") return decide(rules, facts, "ask", "user-ask-rule", `an ask rule matches ${resolved.ruleName}`);
  // Pi's grep reads every file in a folder it searches: those `read` may not open are left out, or refused when its own glob picks them.
  const searched = resolved.builtinFile && call.tool === "grep" ? facts.paths[0] : undefined;
  if (searched && env.isDirectory?.(searched.resolved) === true) {
    const plan = searchPlan(absolutize(searched.raw, env.cwd, env), (resolved.target as { glob?: unknown }).glob as string | undefined, rules, env);
    if (plan.kind === "picked") {
      const fact = pathFact(plan.file, "read", env.cwd, rules, env);
      const paths = { ...facts, paths: [...facts.paths, fact], searchGlob: true as const };
      return plan.protection === "secret"
        ? decide(rules, paths, "deny", "secret-path", `protected secret: ${fact.resolved}, picked by the search's glob`)
        : decide(rules, paths, "deny", "user-deny-rule", `a refused directory: ${fact.resolved}, picked by the search's glob`);
    }
    if (plan.kind === "unseen") return decide(rules, facts, "ask", "unseen-search", `what a search of ${searched.resolved} reads could not be listed`);
  }
  // Pi's find lists every name below the folder it searches and cannot leave a folder out: a refused one there refuses it.
  const listed = resolved.builtinFile && call.tool === "find" ? facts.paths[0] : undefined;
  const below = listed && env.isDirectory?.(listed.resolved) === true ? refusedBelow(absolutize(listed.raw, env.cwd, env), rules, env)[0] : undefined;
  if (below) return decide(rules, { ...facts, refusedBelow: below }, "deny", "user-deny-rule", `a refused directory below the folder searched: ${below}`);

  const gap = uncovered(facts.paths, facts);
  if (resolved.builtinFile || rule?.decision === "allow") {
    if (gap) return pathQuestion(rules, facts, gap, env);
    return decide(rules, facts, "allow", rule?.decision === "allow" ? "user-allow-rule" : "inside-directory", resolved.ruleName);
  }
  if (info?.builtin && ONLY_ARRANGE.has(call.tool) && facts.paths.length === 0) return decide(rules, facts, "allow", "builtin-tool", resolved.ruleName);
  const asked = decide(rules, facts, "ask", "no-tool-rule", resolved.ruleName, { kind: "tool", tool: resolved.ruleName, ...(resolved.settled ? { pathFields: resolved.pathFields } : {}) });
  // Pi's PowerShell runs commands this core does not read, so a dangerous one cannot be told apart: only the user answers.
  return info?.builtin && call.tool === "powershell" ? { ...asked, delegable: false } : asked;
}

/**
 * Whether the text mentions a secret, a refused directory or protected configuration, however its path is put
 * together (after a cd, joined in a program, with spaces). A path cannot be found reliably in text the core does
 * not follow, so each protected pattern is looked for by its literal pieces instead: `.git/config` is mentioned
 * when both `.git` and `config` are, anywhere; `*.pem` when `.pem` is; in any case, as the protection itself
 * matches. A piece counts only as a whole name (`.env` is not in `os.environ`), except on a side where the
 * pattern has a wildcard. What the delegate is shown and what the sandbox takes over depend on it: a mention by
 * mistake leaves the question with the user.
 *
 * `readable`: protected configuration alone is mentioned, and only by paths in Pi's own folder that a command
 * that can be read may read too (`~/.pi/agent/extensions/x.ts`): judged by the same rules, so there is no second list.
 */
function namesProtected(text: string, rules: Rules, env: Environment): Facts["mentionsProtected"] {
  const { closed, config } = protectedPieces(rules, env);
  const named = (patterns: RegExp[][], where: string) => patterns.some((pieces) => pieces.every((piece) => piece.test(where)));
  if (named(closed, text)) return true;
  if (!named(config, text)) return undefined;
  return !GOES_UP.test(text) && !named(config, withoutReadable(text, rules, env)) ? "readable" : true;
}

/** `..` somewhere as a name of its own: from a part that is open it leads to what is beside it. */
const GOES_UP = /(?<![\w.])\.\.(?![\w.])/;
/**
 * The text without the paths in Pi's own folder that may be read. A wildcard or a variable in one is a name like any
 * other here: after an open folder it stays inside it, and before one the path is not an open one (`~/.pi/agent/$f`).
 */
function withoutReadable(text: string, rules: Rules, env: Environment): string {
  const spelled = [`${env.home}/.pi`, expandHome(rules.pi?.folder ?? PI_FOLDER, env.home)]
    .map((folder) => (contains(env.home, folder) ? `(?:~|\\$HOME|\\$\\{HOME\\}|${literal(env.home)})${literal(folder.slice(env.home.length))}` : literal(folder)));
  // A list joined by `:` or `,` is several paths. A word ends where a quote, a space or the shell ends it.
  const paths = new RegExp(`(?<![\\w./-])(${spelled.join("|")})(/[^\\s'"\`;|&()<>,:]*)`, "g");
  return text.replace(paths, (word: string, folder: string, rest: string) => {
    const written = folder.replace(/^(?:~|\$HOME|\$\{HOME\})/, () => env.home) + rest;
    const zone = zoneOf(resolvePath(written, env.cwd, env), "read", rules, env, written);
    return zone === "trusted" || zone === "readonly" ? " " : word;
  });
}

/** `closed`: secrets and refused folders. `config`: protected configuration, which may be read. */
interface Pieces { closed: RegExp[][]; config: RegExp[][] }
const PIECES = new WeakMap<Rules, Pieces>();
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function protectedPieces(rules: Rules, env: Environment): Pieces {
  const known = PIECES.get(rules);
  if (known) return known;
  const piecesOf = (pattern: string): RegExp[] => pattern.split("/").flatMap((segment) => {
    if (!segment || segment === "~" || segment === "**") return [];
    // A segment such as `*.pem` or `.env.*` gives its literal parts; next to a wildcard, anything may follow or precede.
    const parts = segment.split(/[*?]+/);
    return parts.flatMap((part, index) => {
      if (part.length < 2 || /[[\]{}]/.test(part)) return [];
      const before = index === 0 ? "(?<![\\w.-])" : "";
      const after = index === parts.length - 1 ? "(?![\\w-])" : "";
      return [new RegExp(`${before}${literal(part)}${after}`, "i")];
    });
  });
  const exceptions = new Set(rules.secretExceptions.filter((pattern) => !rules.ownSecrets?.includes(pattern)));
  const each = (patterns: readonly string[]) => patterns.map(piecesOf).filter((pieces) => pieces.length > 0);
  const all = {
    closed: each([...rules.secrets.filter((pattern) => !exceptions.has(pattern)), ...rules.directories.filter((directory) => directory.access === "blocked").map((directory) => expandHome(directory.path, env.home))]),
    config: each(rules.configPaths),
  };
  PIECES.set(rules, all);
  return all;
}

/**
 * You Shall Pass: as in Pi without this extension, but for what the user refused. Judged once as in Balanced, for
 * the facts the log keeps, and once without the built-in protections, so that a refusal of the user's is not hidden
 * behind one of them (`cat .env && make` with `make` refused).
 */
function passing(call: ToolCall, rules: Rules, env: Environment, info?: ToolInfo): Decision {
  const views = passingViewsOf(rules);
  const full = evaluate(call, views.full, env, info);
  if (full.kind === "deny" && full.reason === "user-deny-rule") return full;
  const own = evaluate(call, views.own, env, info);
  if (own.kind === "deny") return own;
  // A search whose files could not be listed cannot go on without what the user refused: refused, with why.
  if (own.reason === "unseen-search") return decide(views.own, own.facts, "deny", "unseen-search", own.detail);
  return { kind: "allow", reason: "pass-mode", detail: `you shall pass: ${full.reason}`, facts: full.facts, delegable: false };
}

export function evaluate(call: ToolCall, rules: Rules, env: Environment, info?: ToolInfo): Decision {
  if (rules.level === "pass") return passing(call, rules, env, info);
  const input = call.input as { command?: unknown } | null | undefined;
  const shell = call.tool === "bash" && info?.builtin !== false && typeof input?.command === "string";
  const offered: Suggestion[] = [];
  let decision = shell ? evaluateShell(input.command as string, rules, env, offered) : evaluateTool(call, rules, env, info);
  if (!shell) decision = saying(decision, pathsSay(decision.facts.paths, decision.facts));
  // A decision that can only be answered once has no place for an alternative: its type says so.
  if (offered.length && decision.kind === "ask" && decision.reason === "no-command-rule" && !decision.once) decision = { ...decision, alternatives: offered };
  // A line not followed may name, inside a program or a value, what only the user may decide about: not for the delegate.
  const named = shell && decision.reason === "complex-shell" ? namesProtected(input.command as string, rules, env) : undefined;
  if (named) decision = { ...decision, delegable: false, facts: { ...decision.facts, mentionsProtected: named } };
  // Where the reason given is a rule of the user's, the allow rules that held are not named beside it: the two would
  // read as a contradiction.
  if (decision.overruled && USER_RULE_REASONS.has(decision.reason)) { const { overruled: _overruled, ...rest } = decision; decision = rest as Decision; }
  return strictly(rules, decision);
}
