/**
 * What the user reads about permission diagnostics, kept apart from `copy.ts` for room. `copy.ts` takes it in as
 * `text.diagnostics`; a test fails on wording written anywhere but these files.
 */
import type { Exported, Incomplete, NotExported } from "../../src/permissions/diagnostics/export.ts";
import type { Group, Measure, Statistics } from "../../src/permissions/diagnostics/statistics.ts";

const size = (bytes: number) => (bytes < 1024 ** 2 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`);
/** `undefined`: the folder cannot be read. */
type Bytes = number | undefined;
/** Why nothing is saved now. */
const PAUSED = {
  full: "Collecting is paused because the diagnostics use 1 GB. To continue, delete them.",
  unwritable: "Collecting is paused because the diagnostics could not be written. Saving is tried again after 30 seconds.",
  unknown: "Collecting is paused because the setting for permission diagnostics cannot be read. It continues when the setting is readable again. To stop it, turn permission diagnostics off.",
} as const;

const number = (value: number) => value.toLocaleString("en-US");
/** A number and what part of `all` it is. */
const part = (value: number, all: number) => `${number(value)}${all ? ` (${value && value / all < 0.01 ? "under 1" : Math.round((value / all) * 100)}%)` : ""}`;
const time = (at: string | undefined) => { const date = new Date(at ?? NaN); return Number.isNaN(date.getTime()) ? "not known" : date.toLocaleString("sv-SE").slice(0, 16); };
/** The numbers above zero, with their names, most first. */
const listed = <K>(counts: ReadonlyMap<K, number>, name: (key: K) => string) => {
  const named = new Map<string, number>();
  for (const [key, value] of counts) named.set(name(key), (named.get(name(key)) ?? 0) + value);
  return [...named].filter(([, value]) => value).sort((a, b) => b[1] - a[1]).map(([key, value]) => `${key} (${number(value)})`);
};
const LOST: Record<string, string> = { full: "the limit of 1 GB was reached", unwritable: "the files were not writable", queue: "too many calls at the same time", record: "the record was too long" };
/** Why something is not complete, by the codes of the records. */
const WHY: Record<string, string> = Object.fromEntries(([
  ["a secret or a name was replaced", ["hidden", "hidden-again", "message-hidden", "hidden-in-export"]],
  ["what it refers to is not in the export", ["missing-in-export"]],
  ["its line was not as it was saved", ["rewritten-in-export"]],
  ["it was too long to save in full", ["cut", "items", "too-long", "too-many", "too-deep", "answers-too-long", "message-cut"]],
  ["a message was written before collecting began", ["messages-before-collection", "message-before-collection"]],
  ["a message was not readable", ["message-not-readable"]],
  ["part of the session was not readable", ["session-not-readable"]],
  ["an earlier message was not saved", ["earlier-messages-not-kept"]],
  ["it is not known who wrote a message", ["author-unknown", "instructions-from-parent-agent"]],
  ["there was no message from you", ["no-message"]],
  ["only the length of a file's content is saved", ["file-content", "secret-file", "only-what-runs"]],
  ["the command was too complex, or its paths were guessed", ["not-understood", "paths-guessed"]],
  ["the content of a script was not read", ["script-not-read"]],
  ["the call was blocked before your rules were checked", ["not-judged"]],
  ["the call was about the diagnostics themselves", ["own-data"]],
] as const).flatMap(([words, codes]) => codes.map((code) => [code, words])));
const COMPLETE: Record<Measure, string> = { decision_replayable: "The decision can be checked again", authorization_context_complete: "Your messages are complete", operation_evidence_complete: "The call is complete", delegate_input_complete: "What Approve for me received is complete" };
const TOOLS: Record<Group, string> = { bash: "Bash", files: "Read, Write and Edit", builtin: "Other built-in tools", extension: "Tools from extensions", unknown: "Not known" };
const NOT_EXPORTED: Record<NotExported, string> = {
  nothing: "Nothing was exported because no diagnostics are saved.",
  "no-records": "Nothing was exported because the saved files have no record that can be read.",
  unreadable: "Nothing was exported because the saved diagnostics cannot be read. Make sure that their folder is readable.",
  linked: "Nothing was exported because the folder of the saved diagnostics is a link. Replace the link with the folder itself, and try again.",
  changed: "Nothing was exported because the diagnostics were deleted or replaced during the export.",
  "no-room": "Nothing was exported because the disk does not have enough free space.",
  "not-writable": "Nothing was exported because the folder for the export is not writable. If macOS asks whether your terminal can access that folder, allow it, and try again.",
  moved: "The export was stopped because its folder was moved or replaced. If you moved it, delete the incomplete copy in it.",
  stopped: "The export was stopped. Nothing was exported.",
  failed: "Nothing was exported because an error occurred. Try again.",
};

/** What an export does not have. */
const INCOMPLETE: Record<Incomplete, string> = {
  "left-out": "Some lines or files could not be read and were left out.",
  "not-as-saved": "Some lines were changed after they were saved, for example by another program. Their calls are marked as incomplete.",
  "missing-context": "Some records refer to rules, tools, messages or calls that are not in the saved files.",
};

/** The pages of the statistics, each as its lines. Every percentage says of what it is. */
const PAGES = {
  files: (s: Statistics) => [
    `First record: ${time(s.first)}`, `Latest record: ${time(s.last)}`, `Collections: ${number(s.batches)} (a new one begins when you turn diagnostics on, or delete them while they are on)`, `Files: ${number(s.files)}`, `Records: ${number(s.records)}`, "",
    `Records that were not saved: ${number([...s.gaps.values()].reduce((sum, more) => sum + more, 0))}`, ...listed(s.gaps, (why) => LOST[why] ?? "another reason").map((line) => `  ${line}`),
    `Last time that the files were not writable: ${s.failed === undefined ? "never" : `between ${time(s.failed.from)} and ${time(s.failed.to)}`}`,
    `Damaged lines: ${number([...s.bad.values()].reduce((sum, more) => sum + more, 0))}`, `Files with an unfinished last line: ${number(s.unfinished)}`,
    ...(s.left.has("unreadable") ? [`Files that cannot be read, and are not counted here: ${number(s.left.get("unreadable")!)}`] : []),
  ],
  decisions: (s: Statistics) => {
    const of = (who: "auto" | "delegate" | "user") => [s.decided.get(`${who}-allow`) ?? 0, s.decided.get(`${who}-deny`) ?? 0] as const;
    const [[allowed, blocked], byDelegate, byUser] = [of("auto"), of("delegate"), of("user")];
    const both = ([yes, no]: readonly [number, number]) => `${part(yes + no, s.calls)}, ${number(yes)} allowed and ${number(no)} blocked`;
    const ended = [...s.ended.values()].reduce((sum, more) => sum + more, 0);
    const how = (name: "ok" | "error" | "not-started" | "unknown") => part(s.ended.get(name) ?? 0, ended);
    return [
      `${number(s.calls)} calls were checked. The first percentages are of these calls.`, `  Allowed automatically: ${part(allowed, s.calls)}`, `  Blocked automatically: ${part(blocked, s.calls)}`, `  Decided by Approve for me: ${both(byDelegate)}`, `  Decided by you: ${both(byUser)}`, `  No saved decision: ${part(s.decided.get("none") ?? 0, s.calls)}`,
      `${number(s.counted)} of the calls allowed automatically were only counted.`, `Questions that you answered: ${number(s.questions)}. In ${number(s.modelAsks)} cases, Pi asked about a call that was blocked before.`, "",
      "Approve for me", `  Calls prepared for it: ${number(s.entered)}`, `  Requests sent to its model: ${number(s.sent)}, for ${number(s.sentCalls)} calls`, `  Calls that used an earlier answer: ${number(s.reused)}`, `  Calls that it did not allow, but you did: ${number(s.overruled)}. This does not mean that it was wrong.`, "",
      `How the ${number(ended)} allowed calls with details ended`, `  Without an error: ${how("ok")}`, `  With an error: ${how("error")}`, `  Not started: ${how("not-started")}`, `  Not known: ${how("unknown")}`,
    ];
  },
  completeness: (s: Statistics) => {
    const requests = s.calls - s.counted + s.modelAsks;
    return [
      `${number(requests)} calls are saved with details. This page shows whether something is missing from them.`,
      ...(Object.keys(COMPLETE) as Measure[]).flatMap((name) => {
        const { yes, no, unknown, why } = s.measures.get(name)!;
        const all = yes + no + unknown;
        const reasons = listed(why, (code) => WHY[code] ?? "another reason").slice(0, 3);
        return ["", `${COMPLETE[name]} (${number(all)} ${name === "delegate_input_complete" ? "requests" : "calls"})`, `  Yes: ${part(yes, all)}. No: ${part(no, all)}. Not known: ${part(unknown, all)}.`, ...(reasons.length ? [`  Main reasons: ${reasons.join(", ")}`] : []), ...(name === "delegate_input_complete" ? [`  Does not apply to ${number(requests - s.sentCalls)} calls because nothing was sent.`] : [])];
      }), "",
      `Calls with a secret or a name replaced: ${number(s.lost.get("hidden") ?? 0)}`, `Calls with shortened text: ${number(s.lost.get("cut") ?? 0)}`, `Calls with something left out: ${number(s.lost.get("omitted") ?? 0)}`, `Calls whose rules, tool or messages are missing from the files: ${number(s.missing)}`,
    ];
  },
  tools: (s: Statistics) => [`${number(s.calls)} calls were checked. The percentages are of these calls.`, ...(Object.keys(TOOLS) as Group[]).map((group) => `  ${TOOLS[group]}: ${part(s.tools.get(group) ?? 0, s.calls)}`)],
};
export type StatisticsPage = keyof typeof PAGES;

export const diagnosticsText = {
  row: "Permission diagnostics",
  rowHelp: "Saves details of permission decisions on this computer. Off by default.",
  /** On the main page: the value of its row. */
  value: (on: boolean, bytes: Bytes, paused?: keyof typeof PAUSED) => (!on ? (bytes === undefined ? "off · size not known" : bytes ? `off · ${size(bytes)} saved` : "off") : paused ? "paused" : `on · ${bytes === undefined ? "size not known" : size(bytes)}`),
  about: "Permission diagnostics help you find out why a call was asked about, allowed or denied.",
  state: (on: boolean, bytes: Bytes, folder: string, paused?: keyof typeof PAUSED, lost = 0) => [
    ...(on && paused === "unknown" ? [] : [on ? "Permission diagnostics are on." : "Permission diagnostics are off."]),
    ...(on && paused ? [PAUSED[paused]] : []),
    ...(lost ? [`${lost} ${lost === 1 ? "record was" : "records were"} not saved.`] : []),
    bytes === undefined ? `The size of the saved files is not known because ${folder} cannot be read.` : bytes ? `${size(bytes)} saved in ${folder}` : "Nothing is saved.",
  ].join("\n"),
  settings: { on: "Permission diagnostics" },
  onOff: (on: boolean) => `Permission diagnostics: ${on ? "on" : "off"}`,
  /** The one question before anything is collected. */
  consentTitle: "Turn on permission diagnostics?",
  consentBody: (folder: string) => [
    "When they are on, details of permission decisions are saved. They help you find out why a call was asked about, allowed or denied. This continues in every Pi window and new session until you turn it off.",
    "",
    "What is saved:",
    "- commands and what tools are called with, including in subagents",
    "- the content of scripts and of files that decide what runs, when Pi writes them. For other files, only the length",
    "- your latest message and up to five messages before it, if you write them after you turn this on",
    "- your permission rules, your answers, and what Approve for me received and answered",
    "- the names of files, folders and projects",
    "",
    "Passwords, keys and email user names are replaced where they are recognized. Some can remain, so treat these files as private.",
    "",
    `The files stay on this computer, in ${folder}. Nothing is uploaded. At 1 GB, collecting pauses.`,
    "In You Shall Pass, Pi can read these files.",
    "",
    "To turn it off or delete the files, use /permissions diagnostics.",
  ].join("\n"),
  agree: "Turn on",
  cancel: "Cancel",
  needsTerminal: "You can turn on permission diagnostics only in Pi's terminal because you must confirm what is saved.",
  turnedOn: "Permission diagnostics are on. To turn them off, use /permissions diagnostics off.",
  notTurnedOn: "Permission diagnostics are still off because the setting could not be saved.",
  cancelled: "Nothing changed. Permission diagnostics are still off.",
  turnedOff: (bytes: Bytes) => `Permission diagnostics are off.${bytes !== 0 ? " The saved files are still there. To delete them, use /permissions diagnostics clear." : ""}`,
  offHereOnly: "Permission diagnostics are off in this window. The setting could not be saved, so other windows can still collect.",
  remove: "Delete the saved diagnostics…",
  removeTitle: (bytes: Bytes) => `Delete the saved diagnostics${bytes === undefined ? "" : ` (${size(bytes)})`}?`,
  removeBody: (on: boolean) => `This deletes the diagnostics from every Pi window. You cannot undo this. Your rules and the list of recent decisions stay.${on ? " Permission diagnostics stay on." : ""}`,
  yes: "Delete",
  removed: "The saved diagnostics are deleted.",
  notRemoved: "Some of the diagnostics could not be deleted. Try again.",
  nothing: "There are no saved diagnostics to delete.",
  notAsked: "Nothing was deleted because this session cannot show a question.",
  statistics: {
    label: "Statistics", help: "Counts from the saved diagnostics. No command or message is shown.", reading: "Reading the saved diagnostics…", stopKey: "stop",
    tabs: [{ id: "files", label: "Files" }, { id: "decisions", label: "Decisions" }, { id: "completeness", label: "Completeness" }, { id: "tools", label: "Tools" }] satisfies { id: StatisticsPage; label: string }[],
    title: "Statistics of permission diagnostics",
    page: (page: StatisticsPage, statistics: Statistics) => (statistics.records || page === "files" ? PAGES[page](statistics) : ["No records are saved yet."]).join("\n"),
    limit: "The limit is 1 GB.",
    failed: "The saved diagnostics could not be read. Try again.",
    linked: "The saved diagnostics were not read because their folder is a link. Replace the link with the folder itself, and try again.",
  },
  folder: { open: "Open the folder", none: (folder: string) => `${folder} does not exist yet. It is created when you turn on permission diagnostics.`, notOpened: (folder: string) => `The folder could not be opened. It is ${folder}` },
  export: {
    label: "Export the saved diagnostics…",
    title: "Export the saved diagnostics?",
    body: (into: string, bytes: Bytes) => [
      `A copy of everything that is saved (${bytes === undefined ? "size not known" : `about ${size(bytes)}`}) goes into a new folder in ${into}. It is for your own use, for example to look at the diagnostics of two computers together.`,
      "",
      "The copy has your messages, commands, scripts, permission rules and answers, what Approve for me received, and the names of files, folders and projects.",
      "",
      "Passwords, keys and email user names are replaced where they are recognized. Some can remain, and the copy is not anonymous. Do not give it to anyone who must not read these things.",
      "",
      "Nothing is uploaded. In the new folder, the copy is an ordinary folder. Pi can read it where your permission settings allow it, and deleting the saved diagnostics does not delete it.",
    ].join("\n"),
    agree: "Export", working: "Exporting the saved diagnostics…",
    done: ({ folder, records, bytes, hidden, because }: Extract<Exported, { folder: string }>) => [`The export is ready${because.length ? ", but it is not complete" : ""} (${number(records)} records, ${size(bytes)}).`, "", folder, ...(hidden ? ["", `In ${number(hidden)} records, something more was replaced or is marked as no longer complete.`] : []), ...(because.length ? ["", ...because.map((why) => INCOMPLETE[why]), "The details are in manifest.json."] : [])].join("\n"),
    open: "Open the exported folder", close: "Close",
    failed: (why: NotExported, left?: string) => `${NOT_EXPORTED[why]}${left === undefined ? "" : ` An incomplete copy could not be deleted. Delete it yourself: ${left}`}`,
    needsTerminal: "You can export the diagnostics only in Pi's terminal because you must confirm what the export contains.",
  },
  /** Said once when it stops. */
  paused: (why: keyof typeof PAUSED) => `${PAUSED[why]} Your permission settings work as before.`,
  /** After the command, in the list of completions. */
  words: { on: "Turn permission diagnostics on (Pi asks you to confirm)", off: "Turn permission diagnostics off", status: "Whether permission diagnostics are on, and how much is saved", clear: "Delete the saved diagnostics", export: "Copy the saved diagnostics to a folder (Pi asks you to confirm)" } as Record<string, string>,
};
