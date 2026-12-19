/** Every word of the tool sets: what the user reads, and what the model is told. */
import type { BashLimit, ToolSet } from "../../src/toolsets/model.ts";
import type { ToolCodeFinding } from "../shared/capabilities.ts";

const bashWords: Record<BashLimit, string> = { all: "all commands", "read-only": "read-only commands", off: "no commands" };
const toolCount = (set: ToolSet) => (set.tools === "all" ? "all tools" : set.tools.length === 1 ? "1 tool" : `${set.tools.length} tools`);

/** The sandbox commands may run in: on, off, or none, as without the extension that has one. */
export type Sandbox = "on" | "off" | "none";

/** What a set keeps when its tools and commands go back to a preset. */
interface Kept { shortcut: boolean; instructions: boolean }
const stays = ({ shortcut, instructions }: Kept): string => (shortcut && instructions ? " The shortcut and the instructions for Pi stay." : shortcut ? " The shortcut stays." : instructions ? " The instructions for Pi stay." : "");

export const words = {
  commandHelp: "Choose which tools Pi can use",
  loadoutLabel: "tool set",
  flagHelp: "Start with this tool set",
  flagUnknown: (name: string) => `There is no tool set named ${name}. The normal tools apply.`,
  status: (name: string, notReadOnly: boolean, hasSandbox: boolean) => (notReadOnly ? `tool set: ${name} (${hasSandbox ? "no sandbox, so " : ""}not fully read-only)` : `tool set: ${name}`),
  switched: (name: string) => `Tool set: ${name}.`,
  switchedNormal: "Tool set: normal. Pi can use its usual tools again.",
  noSuchSet: (name: string, names: readonly string[]) => `There is no tool set named ${name}. Tool sets: ${names.join(", ")}.`,
  setGone: (name: string) => `The saved tool set ${name} no longer exists. This session keeps using it as it was.`,
  fileProblem: (file: string) => `The tool sets file ${file} cannot be read. The presets apply, and changes are not saved until the file is fixed or removed.`,
  setsProblem: (names: readonly string[]) => (names.length === 1
    ? `This saved tool set cannot be read and is not offered: ${names[0]}.`
    : `These saved tool sets cannot be read and are not offered: ${names.join(", ")}.`),
  notSaved: "The change was not saved. Nothing changed.",
  page: {
    title: "Which tool set should Pi use?",
    inUse: "in use",
    summary: (set: ToolSet) => `${toolCount(set)}, ${bashWords[set.bash]}`,
    normal: "Does not limit tools or commands",
    normalHelp: "Pi uses its usual tools and commands. Any permission rules still apply.",
    readOnlyHelp: (sandbox: Sandbox) => (sandbox === "on"
      ? "Pi can only read in the sandbox (cannot change files). Pi asks about sites."
      : sandbox === "off"
        ? "The sandbox is off. Known read-only commands cannot reach the internet."
        : "Pi can read files and run read-only commands (cannot reach the internet)."),
    chatOnlyHelp: "Pi can only reply in the chat. It cannot use tools or run commands.",
    purePi: "Restarts Pi without extensions",
    purePiHelp: "Pi runs without extensions, skills or permission checks, with full access.",
    edit: "Change a tool set…",
    editHelp: "Change the tools and commands of a tool set, or remove one that you created.",
    new: "New tool set…",
    newHelp: "Create a tool set, empty or based on a preset.",
    newTitle: "What should the new tool set start from?",
    newEmpty: "Nothing selected",
    newEmptyHelp: "No tools and no commands. You choose each one.",
    newFrom: (name: string) => `Based on ${name}`,
    newFromHelp: (set: ToolSet) => `Starts with ${toolCount(set)}, ${bashWords[set.bash]}. You can change them next.`,
    backTo: (name: string) => `Restore ${name}`,
    backToHelp: (name: string, kept: Kept) => `Removes your changes and restores the tools and commands of ${name}.${stays(kept)}`,
    notReset: (name: string) => `The tool set ${name} was not changed because the settings file could not be written.`,
    notRemoved: (name: string) => `The tool set ${name} was not removed because the settings file could not be written.`,
    editTitle: "Which tool set do you want to change?",
    newName: "Name of the new tool set",
    badName: "Use letters, numbers, - and _ only. The names normal and pure-pi are taken.",
    nameTaken: (name: string) => `A tool set named ${name} already exists.`,
    setTitle: (name: string) => `Which tools can Pi use in tool set ${name}?`,
    groupPi: "Pi",
    bash: (limit: BashLimit) => `Commands Pi can run: ${limit === "off" ? "none" : limit}`,
    bashHelp: (limit: BashLimit, hasSandbox: boolean) => `${limit === "all" ? "Pi can run any command. Any permission rules still apply." : limit === "off" ? "Pi cannot run commands." : !hasSandbox ? "Only commands known to be read-only can run." : "Read-only commands run in a sandbox that blocks writes outside a temporary folder. Without the sandbox, only commands known to be read-only can run, which is less strict."} Choose all, read-only or none.`,
    network: "Internet for read-only commands",
    networkHelp: (sandboxed: boolean) => (sandboxed
      ? "When on, read-only commands can download from the sandbox's list of sites, and Pi asks about other sites. Uploads and git pushes are blocked."
      : "This works only when the sandbox is on. Without the sandbox, commands cannot reach the internet."),
    allTools: "All tools",
    allToolsHelp: "Allows every tool, including tools added later. Commands have their own setting.",
    key: (key: string | undefined) => `Shortcut: ${key?.trim() || "none"}`,
    keyHelp: "A key combination that switches to this tool set.",
    keyTitle: "Shortcut for this tool set, such as ctrl+alt+r. Leave it empty for no shortcut. This applies after /reload.",
    instructions: (text: string | undefined) => `Instructions for Pi: ${text?.trim() || "none"}`,
    instructionsHelp: "Text that Pi reads while this tool set is in use, such as what it should not do.",
    instructionsTitle: "Instructions for Pi while this tool set is in use. Leave it empty for none.",
    remove: "Remove this tool set",
    removeHelp: "Removes this tool set. If it is in use, the normal tool set applies.",
    reset: "Restore the preset",
    resetHelp: (kept: Kept) => `Removes your changes to the tools and commands.${stays(kept)}`,
    look: (count: number) => (count === 0 ? "Read the code of selected tools" : count === 1 ? "Read the code of 1 tool" : `Read the code of ${count} tools`),
    lookAction: "Read the code of a tool…",
    lookActionHelp: "A model reads the code and says whether the tool makes changes or sends data to the network.",
    lookTitle: "Which tool's code should a model read? The result says whether the tool makes changes or sends data to the network.",
  },
  note: {
    notRead: "code not read",
    noNote: "code read (nothing said about reading or writing)",
    outOfDate: "possibly out of date",
    seesOthers: "shows Pi what other tools exist, but they stay blocked",
    says: "says it only reads (not checked)",
    effect: (finding: ToolCodeFinding) => {
      const changes = finding.changes === "yes" ? "makes changes" : finding.changes === "no" ? "only reads" : "not sure whether it makes changes";
      return finding.sendsOut === "yes" ? `${changes}, sends data to the network` : finding.sendsOut === "unknown" ? `${changes}, not sure whether it sends data to the network` : changes;
    },
  },
  purePi: {
    noScreen: "“pure-pi” needs the terminal view because Pi restarts there. This session cannot show it.",
    failed: "Pi could not restart without extensions. Run pi to start it again.",
  },
  toModel: {
    normal: "The user chose the tool set \"normal\". Any limit from an earlier tool set is gone, and your usual tools are back.",
    noLimit: (set: string) => `The user chose the tool set "${set}", which does not limit tools or commands. Your usual tools are back.`,
    notInSet: (tool: string, set: string) => `The tool ${tool} is not in the tool set "${set}" that the user chose, so it did not run. Do not call it again. If you need it, ask the user to change the tool set.`,
    bashOff: (set: string) => `The tool set "${set}" that the user chose does not allow commands, so this did not run. Do not call bash again. If you need it, ask the user to change the tool set.`,
    notReadOnly: (set: string) => `The tool set "${set}" that the user chose allows only read-only commands. This command is not known to be read-only, so it did not run. If you need it, say so. The user can run it with !command or change the tool set.`,
    section: (set: ToolSet, sandboxed: boolean, tools: readonly string[]) => {
      const lines = [`The user chose the tool set "${set.name}". ${tools.length ? `You can use only these tools: ${tools.join(", ")}.` : "You cannot use any tools."} To do more, tell the user, who can change the tool set.`];
      if (set.bash === "off") lines.push("You cannot run commands.");
      if (set.bash === "read-only") {
        lines.push(sandboxed ? "Commands run in a sandbox where nothing can be changed outside a temporary folder. A write fails with \"Operation not permitted\". Do not try other ways to write." : "Only commands known to be read-only can run. Others are blocked.");
        lines.push(sandboxed && set.network !== false ? "Commands can read from the network. Uploads and git pushes are blocked." : "Commands cannot reach the network.");
        lines.push("Do not try to change anything. Describe what you would change instead.");
      }
      return lines.join(" ");
    },
    instructions: (set: string, text: string) => `The user's instructions for the tool set "${set}": ${text}`,
    loadout: "This tool only serves the tool sets. It cannot be called.",
    cannotCheck: "This call was blocked because the active tool set could not be checked.",
  },
};
