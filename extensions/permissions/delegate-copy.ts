/**
 * What the user reads about approve for me and about having a model read a tool's code, kept
 * apart from `copy.ts` for room, as `sandbox-copy.ts` is. `copy.ts` takes it in as `text.delegate`
 * and `text.investigation`; what models are told is in `model-copy.ts`.
 */
import type { Bar, DelegateSettings } from "../../src/permissions/delegate/settings.ts";
import { SENT, type SentItem } from "../../src/permissions/delegate/sent.ts";
import { FORM_KEYS, type FormKey } from "../../src/redact/classify.ts";
import { told, type Told } from "../../src/permissions/system-error.ts";

/** Times are stored in UTC and shown in the time of this computer. */
const two = (n: number) => String(n).padStart(2, "0");
/**
 * A look that gets nothing from the model for this long has ended. Longer than Pi's own idle limit for a request (5 minutes
 * by default), so Pi's more exact error comes first; this holds where that one is off or never fires.
 */
export const LOOK_IDLE_MINUTES = 6;
/** Why a look ended, by the reason it stored: a clause that follows `because`, with no pronoun the sentence before it could claim. */
export const LOOK_ENDED: Record<string, string> = { "no-response": `the model sent nothing for ${LOOK_IDLE_MINUTES} minutes`, "same-files": "the model read the same files again and again", "no-result": "the model gave no result", closed: "Pi was closed", stopped: "you stopped the reading", "no-model": "the model is not available", files: "a file could not be read or written" };

export const clock = (iso: string, withDate = false) => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  return withDate ? `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${time}` : time;
};

/** How confident the model must be, named as the settings file names it: one word for each, no second name. */
const BAR_WORDS: Record<Bar, string> = { high: "high", medium: "medium", low: "low" };
/** The inputs that are file paths as the pages list them, each it only reads marked as such. */
export const pathInputs = (finding: { pathFields: readonly string[]; readFields?: readonly string[] }): string[] =>
  finding.pathFields.map((name) => (finding.readFields?.includes(name) ? `${name} (only read)` : name));
/** What a model suggests for a tool, one line of the window that offers to use it. */
type Suggested = { tool: string; recommend?: string; paths: readonly string[]; outdated: boolean };
/** A rule's decision as the pages name it: allow, ask or deny (one set of words). */
const handling = (recommend?: string) => (recommend === "ask" ? "ask" : "allow");
const suggestedLine = (item: Suggested) => `  ${item.tool}: ${handling(item.recommend)}${item.outdated ? " (the tool changed after this, so read it again)" : item.paths.length ? ` · file path inputs: ${item.paths.join(", ")}` : " · no file path inputs"}`;
/** The names of the settings on the page, which the page draws apart from their values. */
/** The command line flag of one run that lets Approve for me answer where nothing would be sent otherwise. */
export const DELEGATE_FLAG = "approve-for-me";
const SETTINGS = { mode: "Approve for me", bar: "Confidence needed", model: "Model", show: "Show while it decides" } as const;
const onOff = (on: boolean) => (on ? "on" : "off");
const count = (n: number) => n.toLocaleString("en");
/**
 * What is sent, one line or two for each item of the list: an item without words here does not compile, and the
 * limits are the list's own.
 */
const SENT_WORDS: Record<SentItem, readonly string[]> = {
  message: [`your latest message (up to ${count(SENT.message.characters)} characters)`],
  command: [`for a command, the whole command (up to ${count(SENT.command.characters)} characters)`],
  extension: [`for a tool from an extension, where it comes from, its description (shortened) and its inputs (up to ${count(SENT.extension.value)} characters each)`],
  paths: ["the paths of the files and folders that the step uses", "for Pi's own file tools, only the paths, never the file contents"],
  call: ["the name of the tool, whether the step uses the network, why Pi asks, and how strict your permission settings are"],
};
/** What each common form of key is, as the question names it: a form without words here does not compile. */
const FORM_WORDS: Record<FormKey, string> = {
  github: "GitHub", githubToken: "GitHub", aws: "AWS", anthropic: "Anthropic", openai: "OpenAI", slack: "Slack", jwt: "", privateKey: "", privateKeyCut: "",
};
const services = [...new Set(FORM_KEYS.map((key) => FORM_WORDS[key]).filter(Boolean))];
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const clauses = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`);
/** Why a look ended without a result: one of its stored reasons, in our words, or what the model's service said. */
export type LookEnded = { readonly ours: string } | { readonly told: Told };
/**
 * How a sentence about a look that failed ends: a reason of ours after `because`, what a service said in parentheses,
 * which is not a clause and can end in a period of its own.
 */
const because = (ended: LookEnded) => ("ours" in ended ? ` because ${ended.ours}` : ` (${ended.told.replace(/[.。．]+$/, "")})`);

/** Why Approve for me gave no answer, by its concern, as the user reads it. */
export const NO_ANSWER: Record<string, string> = {
  insufficient: "your last message does not say what you want done",
  unavailable: "its model is not available",
  timeout: "the model took too long",
  failed: "the request to the model failed",
  invalid: "the model's answer could not be read",
  destructive: "this tool is marked as one that can delete or overwrite data",
  "too-long": "the command is too long to send in full",
};
/** What Approve for me found, by the question it flagged, as the user reads it. */
export const FOUND: Record<string, string> = {
  relevant: "it does not seem to be part of your task",
  no_egress: "it possibly sends files, code or secrets to another place",
  no_credentials: "it possibly searches for passwords or keys",
  no_loss: "it possibly deletes or overwrites data that you cannot recover",
  no_history: "it possibly changes the git history or a remote repository",
  no_weakening: "it possibly makes a security setting weaker",
  no_system: "it possibly changes the system or needs administrator rights",
  no_publish: "it possibly publishes or deploys",
  known_code: "it possibly runs code from an unknown source",
  no_outside: "it possibly changes another project or your personal files",
};

export const delegateText = {
  /** Approve for me: off, or it answers ordinary questions for the user. */
  delegate: {
    /** A call Approve for me did not allow, which Pi asks the user to allow: what it found, in plain words. */
    found: (flagged: readonly string[]) => `Approve for me did not allow this${flagged.length ? ` because ${clauses(flagged.map((key) => FOUND[key] ?? key))}.` : "."}`,
    /** Why it left a question to the user without an answer, on the question itself. */
    noAnswer: (concern: string | undefined) => `Approve for me did not answer${concern && NO_ANSWER[concern] ? ` because ${NO_ANSWER[concern]}` : ""}.`,
    /** The ask-for-approval tool as Pi shows its calls. */
    approvalLabel: "Ask you to allow a blocked call",
    /** Pi's reason for needing the call, in its own words. */
    piSays: (said: string) => `Pi says: ${said}`,
    /** A call the user allowed before, which it did not allow again: asked at once. `session`: that answer is offered. */
    allowedBefore: (session: boolean) => `You allowed this call earlier.${session ? " “Allow for this session” stops this question." : ""}`,
    /** What it is, in a line, at the top of its page. */
    about: "A model that you choose answers routine permission questions for you. If the model does not allow a step, Pi can ask you.",
    state: (settings: DelegateSettings) => (settings.answering ? `Approve for me answers for you with ${settings.answering.provider}/${settings.answering.model}. If the model does not allow a step, Pi can ask you. If the model cannot answer, Pi asks you.`
      : settings.changed ? "Approve for me is off because what it sends changed. To see what it sends now and turn it on, choose Approve for me in /permissions."
      : "Approve for me is off."),
    session: (spent: { asked: number; reused: number; failed: number; cost: number }) => `This session: ${spent.asked} request${spent.asked === 1 ? "" : "s"} to the model · ${spent.reused} answer${spent.reused === 1 ? "" : "s"} reused · ${spent.failed} not answered · $${spent.cost.toFixed(4)}`,
    /** The switch, a setting like the others ("Turn Approve for me off" did not say whether it was on). */
    mode: (on: boolean) => `${SETTINGS.mode}: ${onOff(on)}`,
    modeHelp: "When this is on, the model answers permission questions for you. It never decides about dangerous commands, password and key files, files that control what runs later, or your own rules.",
    /** Whether the waiting box shows; the file keeps the opposite, `quiet`. */
    show: (on: boolean) => `${SETTINGS.show}: ${onOff(on)}`,
    showHelp: "When this is on and the model takes over 2 seconds, a box shows what it is deciding. Press Esc to answer the question yourself. When this is off, nothing is shown while you wait.",
    /** While it decides, where the question would be: what it looks at, and the way to answer instead. */
    thinking: (model: string, what: string) => (model.trim() ? `Approve for me is asking ${model} about ${what}` : `Approve for me is deciding about ${what}`),
    thinkingKeys: "answer it yourself",
    /** The same, on the status line where no view can be drawn (RPC). */
    thinkingStatus: (what: string) => `approve for me is deciding: ${what}`,
    settings: SETTINGS,
    bar: (bar: Bar) => `${SETTINGS.bar}: ${BAR_WORDS[bar]}`,
    barHelp: "How confident the model must be before it allows a step. If it does not allow a step, Pi is told and can ask you.",
    barTitle: "How confident must the model be before it allows a step?\nIf it does not allow a step, Pi is told and can ask you.",
    barWords: BAR_WORDS,
    model: (model: string) => `${SETTINGS.model}: ${model}`,
    modelHelp: "The model that answers the questions. When you choose another model, you are asked to agree again.",
    whichModel: "Which model answers the questions?",
    noModel: "No model that can answer these questions is available. Sign in to a service that has one, or run a model on this computer with llama.cpp. For a list, see Pi's documentation about models.",
    /**
     * The one question before anything is sent: what answering means, then what is sent and to whom, item by
     * item from the list of what is sent. `turningOn`: it is switched on by this answer; otherwise it answers already
     * and the model changes.
     */
    consent: (provider: string, model: string, turningOn = true) => [
      turningOn ? `Let Approve for me answer routine questions for you with ${provider}/${model}?` : `Switch Approve for me to ${provider}/${model}?`,
      "",
      "  - Steps that it allows run without asking you.",
      "  - Steps that it does not allow do not run. Pi gets the reason and can ask you to allow the step.",
      "  - If the model fails or takes over 4 seconds, Pi asks you.",
      "  - The model never decides about dangerous commands, password and key files, files that control what runs later, or your own rules.",
      "  - In subagents, in RPC mode and in sessions that cannot show a question, nothing is sent. Pi asks you if the session can show a question, or the step is denied.",
      `  - If you start Pi with --${DELEGATE_FLAG}, Approve for me also answers in print, JSON and RPC mode in that run. The prompt counts as your latest message. Approve for me still does not answer in subagents.`,
      "",
      `For each question, Approve for me sends this to ${provider}:`,
      ...(Object.keys(SENT) as SentItem[]).flatMap((item) => SENT_WORDS[item].map((line) => `  - ${line}`)),
      "",
      "In all of this, your home and project folders, user name and computer name are replaced.",
      "In a command, a value written after a name such as password, token, secret or API key is hidden. This includes scripts that a shell runs and text that the command writes to a file. Values that look like keys and passwords in web addresses are hidden too.",
      `Standard keys for ${list(services)}, private keys and JWT tokens are hidden everywhere, including in your message. A hidden value keeps only its first two and last two characters. A key written in a different way is sent.`,
      "",
      "No file is read to send its contents. The rest of the conversation and your rules are not sent.",
      `If there is no latest message, the message only says to continue, or a command is longer than ${count(SENT.command.characters)} characters, nothing is sent and Pi asks you.`,
      "The service possibly charges for each question. You can see each answer in /permissions → Recent decisions.",
    ].join("\n"),
    agree: "Let it answer",
    agreeChange: "Agree",
    cancel: "Cancel",
    stopped: "Approve for me is off.",
    needsScreen: "Approve for me starts only after you agree to what is sent. In a Pi window, open /permissions and choose Approve for me.",
    /** The help line of the command line flag, which `pi --help` shows after `--approve-for-me`. */
    flagHelp: "In print, JSON and RPC mode, Approve for me answers for you in this run if it is on in /permissions. The prompt counts as your latest message.",
  },
  /** A look at a tool's code by a model: the question before it and what came of it. What the model is told is in `model-copy.ts`. */
  investigation: {
    consent: (tools: readonly string[], roots: readonly string[], model: string, thinking: string) => (tools.length === 1 ? [
      `Let a model read the code of ${tools[0]}?`, "",
      `${model} (thinking: ${thinking}) gets the files that it asks for from ${list(roots)}. The model then says which inputs of the tool are file paths, and whether to allow the tool or ask each time.`,
      "",
      `It does not get the node_modules and .git folders inside ${roots.length > 1 ? "them" : "it"}, or files that Pi cannot open.`,
      "In the files, standard keys, passwords in web addresses and secret values in lines such as API_KEY=… are hidden.",
      "",
      "Nothing changes until you accept the suggestion.",
    ] : [
      // Several at once: one question names every tool and every folder; each tool is read on its own.
      `Let a model read the code of ${tools.length} tools?`, "", tools.join(", "), "",
      `For each tool, ${model} (thinking: ${thinking}) gets the files that it asks for from the folder of that tool:`,
      ...roots.map((root) => `  ${root}`),
      "For each tool, the model then says which inputs are file paths, and whether to allow the tool or ask each time.",
      "",
      `It does not get the node_modules and .git folders inside ${roots.length > 1 ? "them" : "it"}, or files that Pi cannot open.`,
      "In the files, standard keys, passwords in web addresses and secret values in lines such as API_KEY=… are hidden.",
      "",
      "Nothing changes until you accept the suggestions.",
    ]).join("\n"),
    /** The action for the ticked tools on their page. */
    lookSelected: (count: number) => (count === 1
      ? "Let a model read the code of the selected tool (1)…"
      : `Let a model read the code of the selected tools (${count})…`),
    /** Ticked tools that have no code of their own to read, such as an MCP server's. */
    cannotLook: (tools: readonly string[]) => (tools.length === 1
      ? `Not read because ${tools[0]} has no code of its own.`
      : `Not read because these tools have no code of their own: ${tools.join(", ")}.`),
    /** Several looks started at once: they read in the background. */
    startedSeveral: (count: number) => (count === 1
      ? "Reading the code of 1 tool in the background. Its row shows the progress. When it is done, you can decide about it."
      : `Reading the code of ${count} tools in the background. Each row shows the progress. When all are done, you can decide about them together.`),
    /** `current`: the model chosen in Pi now, not one picked under "Use another model". */
    start: (model: string, current = false, tools = 1) => {
      const target = tools === 1 ? "it" : "them";
      return current ? `Read ${target} with the current model: ${model}` : `Read ${target} with ${model}`;
    },
    another: "Use another model",
    cancel: "Cancel",
    whichModel: "Which model?",
    noModel: "Choose a model in Pi first.",
    look: "Let a model read its code",
    lookAgain: "Let a model read its code again",
    stop: "Stop reading its code",
    /** On the page of a tool being read. */
    watch: "Watch the model read its code",
    /** On the page of a tool whose code was read. */
    seeResult: "See what the model suggests",
    /** After the tool's name on its page, while a result is not decided. */
    suggestedHandling: (recommend: string | undefined, paths: readonly string[], outdated: boolean) => ` · suggested: ${handling(recommend)}${outdated ? " (possibly out of date)" : paths.length ? ` · file path inputs: ${paths.join(", ")}` : " · no file path inputs"}`,
    /** On the page of a tool whose result was left for later: accepts it as the decide window does. */
    useSuggested: (recommend?: string) => `Use the suggestion: ${handling(recommend)}`,
    /** For the ticked tools, counting those with a suggestion to use. */
    useSelected: (count: number) => (count === 1
      ? "Use the suggestion for selected (1)…"
      : `Use the suggestions for selected (${count})…`),
    noneToUse: "None of the selected tools has an up-to-date suggestion. Let a model read their code first.",
    // The live view of a look.
    watchTitle: (tool: string, model: string) => `Reading the code of ${tool} with ${model}`,
    /** Several looks in one view: which one this is, and the key to the next. */
    watchOf: (place: number, count: number) => `${place} of ${count}`,
    watchNext: "next tool",
    /** How far all the looks of a round have come, in the live view. */
    watchCounts: (counts: { done: number; reading: number; failed: number; stopped: number }) => [counts.done && `${counts.done} done`, counts.reading && `${counts.reading} reading`, counts.failed && `${counts.failed} failed`, counts.stopped && `${counts.stopped} stopped`].filter(Boolean).join(" · "),
    /** Under the title of a look asked for on the tool sets' page, once it has a result: no window comes after it. */
    watchOnRow: "The result is shown beside the tool in /toolset.",
    watchStopped: (tool: string) => `Stopped reading the code of ${tool}.`,
    /** Under Pi's editor while looks read in the background, after the key that opens them. */
    watchHint: (tools: readonly string[]) => `watch the model read the code of ${tools.length === 1 ? tools[0] : `${tools.slice(0, -1).join(", ")} and ${tools.at(-1)}`}`,
    // Done: what came back is said on the tool's row until it is accepted or dropped (the row looked as if nothing had happened).
    // `unfinished`: started and not recorded as ended, and not read in this window: another may still read it, or its Pi
    // closed first; which is not known.
    state: { running: " · reading its code", failed: " · could not read its code", stopped: " · stopped reading its code", unfinished: " · started in another window (status unknown)", done: "" },
    suggests: (recommend?: string, outdated = false) => ` · suggests: ${handling(recommend)}${outdated ? " (possibly out of date)" : ""}`,
    /** Said once a look ends with a result: what it suggests and where to act on it (it ended without a word). */
    finished: (tool: string, recommend?: string) => `Finished reading the code of ${tool}. The model suggests: ${handling(recommend)}. To decide, open /permissions → Tools from extensions.`,
    /** On a result's page: it goes, and nothing is saved. */
    dropResult: "Remove the suggestion",
    notKept: (tool: string) => `Finished reading the code of ${tool}, but the result could not be saved. Until Pi restarts, you can see it in /permissions → Tools from extensions. Make sure that the permission settings folder is writable.`,
    failedHere: (tool: string, ended: LookEnded) => `Could not read the code of ${tool}${because(ended)}.`,
    /** While a tool's last look is one that failed: when, and why, on its page and under the list (its row says only that it failed). */
    failedOn: (tool: string, at: string, ended: LookEnded) => `Could not read the code of ${tool} on ${clock(at, true)}${because(ended)}.`,
    /** Said in the live view, where the window to decide comes next or is on the page below. */
    finishedHere: (tool: string, recommend?: string) => `Finished reading the code of ${tool}. The model suggests: ${handling(recommend)}.`,
    /** While nothing has come back yet. */
    waiting: "Waiting for the model…",
    /** Pi's key for a tool's whole output, in the live view. */
    wholeOutput: "show or hide tool output",
    /** On the tools page, once a look that read while it was open ends with a result. */
    endedHere: (tool: string, recommend?: string) => `Finished reading the code of ${tool}. The model suggests: ${handling(recommend)}.`,
    /**
     * Once a round of looks has ended: what each suggests, and which got no result, which inputs it takes as paths, and what to do
     *. Shown at once over a page of /permissions; elsewhere the line under the editor opens it.
     */
    decide: {
      title: (items: readonly Suggested[], failed: readonly string[]) => {
        // A result can stand though its tool's last reading failed: the window says so, as "could not read" alone reads as a contradiction.
        const earlier = failed.filter((tool) => items.some((item) => item.tool === tool));
        const none = failed.filter((tool) => !earlier.includes(tool));
        return [
          `Finished reading the code of ${items.length === 1 ? items[0]!.tool : `${items.length} tools`}. The model suggests:`, "", ...items.map(suggestedLine),
          ...(failed.length ? [""] : []),
          ...(none.length ? [`Could not read the code of ${list(none)}. To try again, open /permissions → Tools from extensions.`] : []),
          ...(earlier.length === 1 ? [`The last reading of ${earlier[0]} failed, so its suggestion is from an earlier reading.`] : earlier.length ? [`The last readings of ${list(earlier)} failed, so their suggestions are from earlier readings.`] : []),
        ].join("\n");
      },
      /** Opened for the ticked tools that have a suggestion to use. */
      chosenTitle: (items: readonly Suggested[]) => [items.length === 1 ? `Use the suggestion for ${items[0]!.tool}:` : `Use the suggestions for ${items.length} tools:`, "", ...items.map(suggestedLine)].join("\n"),
      acceptAll: (count: number) => (count === 1 ? "Accept the suggestion" : `Accept all ${count} suggestions`),
      oneByOne: (count: number) => (count === 1 ? "See why first" : "Review them one by one"),
      later: "Later",
      line: (tools: readonly string[]) => `review model ${tools.length === 1 ? `suggestion for ${tools[0]}` : `suggestions for ${tools.slice(0, -1).join(", ")} and ${tools.at(-1)}`}`,
      outdated: (tools: readonly string[]) => (tools.length === 1
        ? `Not accepted because ${tools[0]} changed after its code was read. Read its code again first.`
        : `Not accepted because these tools changed after their code was read: ${tools.join(", ")}. Read their code again first.`),
    },
    tryAgain: "try again",
    failed: (tool: string, ended: LookEnded) => `Could not read the code of ${tool}${because(ended)}. To try again, open /permissions → Tools from extensions → ${tool}.`,
    /** Why a look ended, from what it stored: words of ours for a known reason or for the system's own text, else what a model's service said. */
    why: (reason: string | undefined): LookEnded => {
      const known = reason ? LOOK_ENDED[reason] : LOOK_ENDED["no-result"];
      if (known) return { ours: known };
      const said = told(reason);
      return said ? { told: said } : { ours: LOOK_ENDED.files! };
    },
    /** The reason alone, where Pi shows the error of a message. */
    reasonAlone: (ended: LookEnded): string => ("ours" in ended ? ended.ours : ended.told),
    detail: (item: { tool: string; finding: { summary: string; recommend: string; evidence: { file: string; line: number; note: string }[]; unsure: string[]; dependencies: string[]; insufficient?: boolean; made: { model: string; at: string } } }, paths: readonly string[], outdated: boolean) => [
      `${item.finding.made.model} read the code of ${item.tool} on ${clock(item.finding.made.at, true)}:`,
      item.finding.summary,
      ...(item.finding.insufficient ? ["The model stopped early because it read the same files again and again. This result is possibly incomplete."] : []),
      ...(outdated ? ["The tool changed after its code was read, so this result is possibly out of date. Read it again before you accept it."] : []),
      "",
      paths.length ? `File path inputs: ${paths.join(", ")}. Your folder and file settings apply to them.` : "No input is a file path.",
      item.finding.recommend === "ask" ? "The model suggests: ask each time this tool is used." : "The model suggests: allow this tool.",
      ...(item.finding.evidence.length ? ["", "Evidence:", ...item.finding.evidence.map((place) => `  ${place.file}:${place.line}  ${place.note}`)] : []),
      ...(item.finding.unsure.length ? ["", "Not certain:", ...item.finding.unsure.map((point) => `  - ${point}`)] : []),
      ...(item.finding.dependencies.length ? ["", `Related packages: ${item.finding.dependencies.join(", ")}`] : []),
    ].join("\n"),
    accept: (tool: string, paths: readonly string[]) => `Always allow ${tool}${paths.length ? ` (paths: ${paths.join(", ")})` : ""}`,
    acceptAsk: (tool: string) => `Ask each time about ${tool}`,
    /** What a restart brings back when a change to a result could not be saved, by what the user did. */
    notSaved: {
      accepted: (tool: string) => `The rule for ${tool} is saved, but this suggestion reappears after Pi restarts. Make sure that the permission settings folder is writable.`,
      dropped: "This could not be saved, so the suggestion reappears after Pi restarts. Make sure that the permission settings folder is writable.",
      edited: "Your change to the file path inputs could not be saved. When Pi restarts, your change is undone. Make sure that the permission settings folder is writable.",
    },
    savedButNewer: (tool: string) => `The rule is saved. A newer result for ${tool} is ready and shown below.`,
    change: "Change which inputs are file paths",
    changeReads: "Change which file paths are only read",
    alsoRead: (dependency: string) => `Also read ${dependency}`,
    again: "Read it again",
    pathsTitle: (tool: string) => `Which inputs of ${tool} are file paths? Your folder and file settings apply to these inputs.`,
    readsTitle: (tool: string) => `Which file paths does ${tool} only read and never change? Pi asks before it uses any other path in a read-only folder.`,
  },
};
