/**
 * What the user reads about permission diagnostics, kept apart from `copy.ts` for room. `copy.ts` takes it in as
 * `text.diagnostics`; a test fails on wording written anywhere but these files.
 */
const size = (bytes: number) => (bytes < 1024 ** 2 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`);
/** `undefined`: the folder cannot be read. */
type Bytes = number | undefined;
/** Why nothing is saved now. */
const PAUSED = {
  full: "Collecting is paused because the diagnostics use 1 GB. To continue, delete them.",
  unwritable: "Collecting is paused because the diagnostics could not be written. Collecting tries again after 30 seconds.",
  unknown: "Collecting is paused because the setting for permission diagnostics cannot be read. It continues when the setting is readable again. To stop it, turn permission diagnostics off.",
} as const;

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
    "Passwords, keys and email names are replaced where they are recognized. Some can remain, so treat these files as private.",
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
  /** Said once when it stops. */
  paused: (why: keyof typeof PAUSED) => `${PAUSED[why]} Your permission settings work as before.`,
  /** After the command, in the list of completions. */
  words: { on: "Turn permission diagnostics on (Pi asks you to confirm)", off: "Turn permission diagnostics off", status: "Whether permission diagnostics are on, and how much is saved", clear: "Delete the saved diagnostics" } as Record<string, string>,
};
