/**
 * What a verdict on a call is made of, as types, and the few parts of it that are needed before the decision core is
 * loaded. Light on purpose: it imports no module that loads the core (`verdict.ts` does), so that Pi starts without it.
 */
import type { ToolIdentity } from "./catalog.ts";
import type { Decision, Environment, Facts, Reason, Rules, ToolCall } from "./evaluate/types.ts";
import type { Offered, RuleInput, Scope } from "./rules/model.ts";
import type { Snapshot } from "./rules/store.ts";

/** What a question is about. */
export type Category = "command" | "path" | "tool" | "dangerous" | "config";
/**
 * `scripts`: allow a directory's scripts in this project; `assignable`: allow once and put the names on the list of variables.
 * `sandbox`: allow, and turn the sandbox on for this session; `folders`: where no sandbox can run, allow, and for this session
 * every command the sandbox would have run unasked.
 */
export type Choice = "once" | "session" | "always" | "deny" | "deny-stop" | "scripts" | "look" | "assignable" | "sandbox" | "folders";
/** What a question may offer for the rest of the session in place of a rule. */
export type SessionOffer = "sandbox" | "folders";
/** An answer, as far as what it may do depends on it. `error`: nobody could be asked. */
export type AnswerValue = { readonly choice: Choice | "cancel"; readonly by: "user" | "delegate" | "error" };

/**
 * The sandbox as it is for one call at one moment: read anew when the call is judged, when its question
 * comes to its turn, when it is let through and when it starts. Never kept from one of these to the next.
 */
export interface Box {
  readonly level: Rules["level"];
  /** The call is one of Pi's shell, and this extension's bash runs it. */
  readonly own: boolean;
  readonly mac: boolean;
  /** Its switch is on, saved or for this session. */
  readonly enabled: boolean;
  /** It runs, and commands can go into it. */
  readonly live: boolean;
  /** The user said no: until their next message it takes nothing over. */
  readonly paused: boolean;
  /** It can hold every protection of the rules. */
  readonly holdsAll: boolean;
  /** Commands run with the secrets closed, without the sandbox mode. */
  readonly closesSecrets: boolean;
  /** Commands run in it in You Shall Pass as well. */
  readonly useInPass: boolean;
  /** The user allowed for this session what it would take over, where none can run. */
  readonly folders: boolean;
  /** The limit a read-only tool set puts on commands. */
  readonly readOnly: false | { readonly network: boolean };
  /** The user listed this command as one that runs outside it. */
  readonly listed: boolean;
  /** Whether what a write to this path opens is below a folder that it keeps closed. */
  readonly belowClosed: (path: string) => boolean;
}

/**
 * Why a call is judged: made (`call`), judged again because it changed while the user answered (`changed`), or asked about
 * by the model after a refusal (`model`), and that again (`model-changed`).
 */
export type Occasion = "call" | "changed" | "model" | "model-changed";

/** All that a verdict follows from. `look`: a question about the tool offers to read its code; `count`: how often a variable was allowed. */
export interface Input {
  readonly call: ToolCall;
  readonly snapshot: Snapshot;
  readonly env: Environment;
  readonly identity?: ToolIdentity;
  readonly box: Box;
  readonly occasion: Occasion;
  readonly look: (tool: string) => boolean;
  readonly count: (name: string) => number;
}

/**
 * In the sandbox, whatever starts, stops or is switched later. `writes`: outside its folders, allowed for this call.
 * `limit`: let through in a read-only tool set, where it was said, or not asked because, it changes nothing: that holds too.
 */
export type Inside = { readonly kind: "inside"; readonly writes: readonly string[]; readonly limit?: Exclude<Box["readOnly"], false> };
/** Where a call that is let through runs. `consented`: the user or Approve for me answered a question that said it runs outside, or the user listed the command. */
export type Binding = Inside | { readonly kind: "unbound" } | { readonly kind: "outside"; readonly consented: boolean };

/** A rule an answer stores, and for how long. */
export type Save = Readonly<{ scope: Scope; rule: RuleInput }>;
/** One answer a question offers, with all that it stores. */
export type Item =
  | { readonly choice: "once" | "deny" | "look" | SessionOffer }
  | { readonly choice: "session" | "always" | "scripts"; readonly save: readonly Save[] }
  | { readonly choice: "assignable"; readonly names: readonly string[] };

/** What an answer is for: another tool, other paths or commands, or another place to run, and it no longer counts. */
export interface Terms {
  readonly source?: string;
  readonly schema?: string;
  /** Every path with its use, and the commands. */
  readonly object: string;
  /** Allowed now, and not said to run outside, it runs in the sandbox. */
  readonly insideNow: boolean;
  /** A read-only tool set keeps every command in the sandbox now (`keptIn`). */
  readonly keptIn: boolean;
}

/** What the user is asked, and all that follows from it: who answers, with what care, and what each answer does. */
export interface Question {
  readonly category: Category;
  /** Allowed, it runs outside the sandbox (`outside`), or with the files open that the shell keeps closed (`secrets`). */
  readonly notice: "none" | "outside" | "secrets";
  /** It would run outside, but a read-only tool set keeps it in the sandbox: it says so. */
  readonly kept: boolean;
  /** Allowed, it runs in the sandbox. */
  readonly contained: boolean;
  readonly speaker: "human" | "delegate-first";
  /** The way to Approve for me is gone, whether or not it may answer. */
  readonly consultable: boolean;
  /** One key must not answer it. */
  readonly careful: boolean;
  /** It changed while the user answered: it says so. */
  readonly askedAgain: boolean;
  readonly items: readonly Item[];
  /** What it offers to remember. */
  readonly offers: readonly Offered[];
  /** What an answer for longer stores, by rule; `undefined` when none is offered. */
  readonly rememberKeys?: readonly string[];
  /** It warns of something that a question about the same call did not warn of before. */
  readonly warning?: Reason;
  /** Names outside the whitelist that it is asked about for: those allowed often enough may go on the list. */
  readonly unlisted: readonly string[];
  readonly variablesOffered: boolean;
  /** It is a search whose files could not be listed. */
  readonly unseen: boolean;
  /** A no pauses the sandbox: not to the model's request to run outside it, which means "stay in it". */
  readonly pauseOnNo: boolean;
}

/** Who answers an ask: the sandbox, by holding the call; the folders the user allowed for this session; or somebody is asked. */
export type Resolution = { readonly kind: "ask" } | { readonly kind: "sandbox"; readonly binding: Inside } | { readonly kind: "folders" };
export type RuleResult =
  /** `how`: only Strict refuses what it would otherwise ask about. */
  | { readonly kind: "deny"; readonly how: "strict" | "rule"; readonly secret: boolean; readonly by: "rule" | "default" }
  | { readonly kind: "allow"; readonly by: "pass" | "rule" | "default" }
  | { readonly kind: "ask" | "confirm"; readonly resolution: Resolution; readonly question: () => Question };

/** One judgement of one call, and all that may be done with it. What reads it decides nothing by the decision's reason or facts again. */
export interface Verdict {
  readonly call: ToolCall;
  readonly occasion: Occasion;
  readonly rule: RuleResult;
  readonly terms: () => Terms;
  readonly version: number;
  /** For the words, the log and what the model is told. */
  readonly decision: Decision;
  /** The rules it was judged with: an answer that replaces one saved after them says so. */
  readonly entries: Snapshot["entries"];
  readonly identity?: ToolIdentity;
  /** An allowed tool whose parameters changed since. */
  readonly schemaChanged: boolean;
  /** The parameter names the tool had when it was allowed. */
  readonly allowedWith?: readonly string[];
  /** The saved settings cannot be used. Nothing to do with a pause of the sandbox. */
  readonly paused: Snapshot["paused"];
  /** Where the call runs, let through into the sandbox as it is at that moment. `told`: whether a question said that it runs outside; `undefined`: none was shown. */
  readonly binding: (box: Box, told: boolean | undefined) => Binding;
  /** The same judgement for another occasion: nothing is judged again. */
  readonly forOccasion: (occasion: Occasion) => Verdict;
}

export function categoryOf(decision: Pick<Decision, "kind" | "reason" | "suggestion" | "facts">): Category {
  if (decision.kind === "confirm") return "dangerous";
  if (decision.reason === "protected-config") return "config";
  if (decision.suggestion?.kind === "directory") return "path";
  return decision.facts.tool === "bash" ? "command" : "tool";
}

/** The call in words, whole. */
export function wholeCallSummary(call: ToolCall, facts: Facts): string {
  const input = call.input as { command?: unknown } | null | undefined;
  if (facts.tool === "bash" && typeof input?.command === "string") return input.command.trim();
  const target = facts.paths[0]?.raw;
  return target ? `${facts.tool} ${target}` : facts.tool;
}

/** An error of ours in place of a judgement: a question that Approve for me does not answer. */
export const failureDecision = ({ tool }: ToolCall, error: unknown): Decision => ({
  kind: "ask", reason: tool === "bash" ? "no-command-rule" : "no-tool-rule", detail: `internal error: ${error instanceof Error ? error.message : String(error)}`,
  facts: { tool, paths: [], commands: [], scriptsAsked: [], network: false }, delegable: false,
});

/** In a read-only tool set nothing runs outside while the sandbox can hold it, whatever was asked for: the one place that says so. */
export const keptIn = (box: Pick<Box, "readOnly" | "live">): boolean => box.readOnly !== false && box.live;

/** Run outside the sandbox: as Pi does (`host`), which somebody agreed to, or with the refused folders closed, where the system can (`refused-profile`). */
export type OutsideRoute = "host" | "refused-profile";
/** How a command starts. */
export type Start =
  | { readonly kind: OutsideRoute | "not-started" }
  /** With the secrets closed; `fallback`, where the system cannot. */
  | { readonly kind: "secrets-profile"; readonly fallback: OutsideRoute }
  | { readonly kind: "inside"; readonly writes: readonly string[]; readonly closeGuesses: boolean; readonly limit: Box["readOnly"] };

/**
 * How a command starts, by where the gate said it runs and the sandbox as it is now. `ready`: the sandbox's package is
 * loaded and shared; `explicit`: the model asked to run it outside. The first line that fits.
 */
export function startFor(binding: Binding, box: Box, ready: boolean, explicit: boolean): Start {
  const mine = binding.kind === "inside";
  // A run outside that someone agreed to runs as it is: a program that starts its own sandbox cannot start inside another.
  const route: OutsideRoute = box.listed || (binding.kind === "outside" && binding.consented) ? "host" : "refused-profile";
  // You Shall Pass runs commands as Pi does without this extension; the sandbox's switch stays as the user set it.
  const bypass = box.level === "pass" && !(box.useInPass && box.live);
  if ((binding.kind === "outside" || (bypass && !mine)) && !keptIn(box)) return { kind: route };
  if (!box.live || !ready) {
    // Let through to run in the sandbox, it never runs outside it.
    if (mine) return { kind: "not-started" };
    // Without the sandbox: with the secrets closed, unless the model asked or the user listed the command.
    return explicit || box.listed ? { kind: route } : { kind: "secrets-profile", fallback: route };
  }
  // A call of You Shall Pass is asked about nothing, so nothing guessed is closed for it.
  // The narrower of the two, where the tool set changed since.
  const limits = [box.readOnly, mine && binding.limit].filter((one) => !!one);
  const limit = limits.length > 0 && { network: limits.every((one) => one.network) };
  return { kind: "inside", writes: mine && !limit ? binding.writes : [], closeGuesses: box.level !== "pass" || mine, limit };
}
