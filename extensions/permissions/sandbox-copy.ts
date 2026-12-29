/**
 * What the user reads about the sandbox mode, kept apart from `copy.ts` for room
 *, the way `model-copy.ts` keeps what models are told. `copy.ts` takes it in as `text.site` and `text.sandbox`;
 * a test fails on wording written anywhere but these files.
 */

import { table } from "../../src/permissions/evaluate/table.ts";
import { ours, type Told } from "../../src/permissions/system-error.ts";

/** Strips a trailing period so a reason fits inside parentheses without double punctuation. */
const trimDot = (value: string) => value.replace(/\.+$/, "");
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The names of the settings on the sandbox's page, which the page draws apart from their values. */
const SETTINGS = { state: "Sandbox", caches: "Cache folders it can change", sites: "Sites it can download from", variables: "Password and key variables it can see", ssh: "Use your SSH agent", inPass: "Use it in You Shall Pass", outside: "Commands that run outside the sandbox" } as const;

export const sandboxText = {
  site: {
    title: (host: string) => `A command in the sandbox wants to reach ${host}. This site is not on the sandbox's list.\nIf you allow it, the command can download from the site, for example with git. It can also send data to the site. With the first option, any command in this sandbox can reach this site until no commands are running.`,
    /** The same question as the others in the terminal: a title, the commands running, and why. */
    heading: (host: string) => `Pi wants to reach ${host} from the sandbox`,
    why: "This site is not on the sandbox's list. If you allow it, commands can download from it, for example with git. They can also send data to it. With the first option, any command in this sandbox can reach this site until no commands are running.",
    unknownCommand: "a command in the sandbox",
    /** Under the box for a note: what becomes of the commands, and when Pi reads it. */
    noteHelp: "The command continues as it is. Pi reads your note afterward.",
    whyHelp: "The command cannot reach the site. Pi reads your reason afterward.",
    /** Esc in the question: the same as Deny. */
    escape: "deny, and pause the sandbox",
    once: "Allow until no sandbox commands are running", session: "Allow for this session", always: (host: string) => `Always allow ${host}`, no: "Deny, and pause the sandbox until your next message", refused: (host: string) => `The user did not allow ${host}. Do not try to reach it another way, and ask the user if it is needed.`,
  },
  sandbox: {
    /** Said once when a no pauses the sandbox, so the line in the status bar is not a surprise. */
    pausedNotice: "The sandbox is paused until your next message. Until then, Pi asks about commands as it does without the sandbox.",
    notRun: (why: Told) => `This command did not run because the sandbox is not available (${trimDot(why)}). Run it again to use the normal permission settings.`,
    gone: ours("it stopped"),
    pausedReason: ours("it is paused until the user's next message"),
    cannotHold: ours("it cannot hold this command"),
    heldReason: (rules: readonly string[]) => ours(`it cannot enforce the ${rules.length === 1 ? "rule" : "rules"} for ${list(rules)}`),
    notStarted: ours("it could not start"),
    /** Standalone notice for pages on non-macOS; plain `string` so it cannot slip into a `Told` fragment slot. */
    onlyMac: "For now, the sandbox works only on macOS.",
    /** Reason fragment for status and notices when the sandbox cannot start on non-macOS. */
    onlyMacReason: ours("it works only on macOS for now"),
    /** Said once: without the sandbox mode, commands could not run with password and key files blocked. */
    secretsNotClosed: "Commands on this computer could not be blocked from password and key files. Commands run as usual, and your permission rules still apply.",
    notListed: (host: string) => `${host} is not on the sandbox's list of sites. Ask the user to allow it.`,
    /** For the model: in You Shall Pass with the sandbox, nobody is asked about a site. */
    passNotListed: (host: string, kept = false) => `${host} is not on the sandbox's list of sites. In You Shall Pass the user is not asked. ${kept ? "In this tool set, commands do not run outside the sandbox. If the command needs this site, tell the user." : "If the command needs this site, run it again with outsideSandbox: true and outsideReason."}`,
    readOnly: (host: string) => `the sandbox allows reading from ${host}, but not writing to it`,
    runsOutside: (alwaysLabel?: string) => `If you allow it, the command runs outside the sandbox, with your full access.${alwaysLabel ? ` “${alwaysLabel}” lets Pi run it outside again without asking.` : ""}`,
    /** In a read-only tool set, about a command that would run outside with another one. `remembers`: an answer it offers is kept for later. */
    staysInside: (remembers: boolean) => `In this tool set, commands run in the sandbox and cannot change your files.${remembers ? " If Pi remembers your answer, it can run this command outside the sandbox in your other tool sets without asking." : ""}`,
    outsideTitle: "Pi wants to run a command outside the sandbox",
    secretsOpenTitle: "Pi wants to run a command with access to your password and key files",
    secretsOpen: (alwaysLabel?: string) => `If you allow it, this command can read and change your password and key files.${alwaysLabel ? ` “${alwaysLabel}” lets Pi run it with access to those files again without asking.` : ""}`,
    /** The model's own reason for it, marked as the model's. */
    modelSays: (said: string) => `Pi says: ${said}`,
    notOurs: "sandbox not used (another extension runs bash)",
  },
  /**
   * The guide when the sandbox is first turned on: only the questions that apply here. The cache
   * folders are a choice in the last question, not one of their own.
   */
  guide: {
    sites: (groups: readonly string[]) => `Commands in the sandbox can download from package sites, such as npm, PyPI, crates.io and GitHub. Pi asks you about other sites.\nThis project also uses ${list(groups)}. Let commands download from those sites too, without asking?`,
    variables: (names: readonly string[]) => (names.length === 1
      ? `This environment variable can hold a password or key. Should commands in the sandbox see it?\n${names[0]}`
      : `These environment variables can hold passwords or keys. Should commands in the sandbox see them?\n${names.join(", ")}`),
    keepOut: (count: number) => (count === 1 ? "Hide it" : "Hide all of them"),
    choose: (count: number) => (count === 1 ? "Choose whether to allow it" : "Choose which to allow"),
    chooseTitle: "Variables that commands in the sandbox can see", goOn: "Continue", yes: "Yes", no: "No",
    on: "Turn it on",
    onWithoutCaches: (count: number) => (count === 1 ? "Turn it on, without this cache folder" : "Turn it on, without these cache folders"),
    notNow: "Not now",
    confirm: (caches: readonly string[], groups: readonly string[], hidden: number) => [
      "Turn the sandbox on?",
      // Why turn it on first: it is what lets Pi ask less.
      "Most commands then run in the sandbox without asking, so Pi asks you much less.",
      "",
      "Commands in the sandbox can change files in the folders that you let Pi read and change, and in /tmp.",
      "",
      ...(caches.length ? [`With “Turn it on”, they can also change ${caches.length === 1 ? "this cache folder" : "these cache folders"}, so package installs can use files that are already downloaded: ${caches.join(", ")}.`, ""] : []),
      `Commands can download from package sites${groups.length ? ` and the sites for ${list(groups)}` : ""}, with git or other tools. Pi asks you about other sites. Commands can also send data to the sites that they reach.`,
      ...(hidden ? ["", `Commands cannot see ${hidden} environment variable${hidden === 1 ? " that can hold" : "s that can hold"} passwords or keys.`] : []),
    ].join("\n"),
  },
  /** The sandbox's own page, from the main page. */
  page: {
    title: "Sandbox: folders and sites",
    /** Said on the page while the permission mode is You Shall Pass. */
    passing: "The permission mode is You Shall Pass, so commands do not run in the sandbox. These settings apply again when you choose another mode, or turn on “Use it in You Shall Pass”.",
    settings: SETTINGS,
    /** What each setting is for, under the list while the cursor is on it. */
    help: {
      state: "When the sandbox is on, most commands run in it without asking. The sandbox limits the folders that commands can change and the sites that they can reach.",
      caches: "Package tools keep downloaded files in these folders. When commands can change these folders, installs can use files that are already downloaded. Commands can also change the folders that you let Pi read and change, and /tmp.",
      sites: "Commands in the sandbox can download from these sites without asking. Pi asks you about other sites. When the sandbox is used in You Shall Pass, other sites are denied and Pi does not ask. A command can also send data to a site that it reaches.",
      variables: "Environment variables that can hold passwords or keys. Commands in the sandbox cannot see them unless you allow them here.",
      ssh: "When this is on, commands in the sandbox can ask your SSH agent to use its keys, for example to sign a commit. Commands still cannot read the key files. They cannot connect over SSH either.",
      inPass: "When this is on, commands run in the sandbox in You Shall Pass too, and nothing is asked. Pi can still run a command outside the sandbox when it needs to. When the sandbox is used in You Shall Pass, sites that are not on the list are denied and Pi does not ask.",
      outside: "These commands always run outside the sandbox, with your full access. Your normal permission settings apply to them.",
    },
    state: (on: boolean) => `${SETTINGS.state}: ${on ? "on" : "off"}`,
    caches: (paths: readonly string[]) => `${SETTINGS.caches}: ${paths.length ? paths.join(", ") : "none"}`,
    addCache: "Add a folder…", addCacheInput: "A folder that commands in the sandbox can change",
    sites: (more: number, allSites = false) => `${SETTINGS.sites}: ${allSites ? "all recommended sites" : "package sites"}${more ? `, and ${more} more` : ""}`,
    all: (count: number) => `All recommended sites (${count})…`,
    allTitle: "All recommended sites",
    allBody: (count: number) => `This lets commands in the sandbox download from ${count} sites, including cloud providers and Linux package sources. A command can also send data to any site that it reaches. Allow these sites?`,
    saved: (host: string) => `${host}: always allowed`, remove: "Remove",
    variables: (names: readonly string[]) => `${SETTINGS.variables}: ${names.length ? names.join(", ") : "none"}`,
    ssh: (on: boolean) => `${SETTINGS.ssh}: ${on ? "on" : "off"}`,
    inPass: (on: boolean, session: boolean) => `${SETTINGS.inPass}: ${on ? "on" : "off"}${session ? " (this session)" : ""}`,
    outside: (list: readonly string[]) => `${SETTINGS.outside}: ${list.length ? list.join(", ") : "none"}`,
    addOutside: "Add a command…", addOutsideInput: "A command that always runs outside the sandbox, for example docker compose",
    again: "Run setup again…", notSaved: "The sandbox settings could not be saved.",
  },
  /** The groups of sites a project's files suggest. */
  groups: table({ go: "Go", java: "Java (Maven, Gradle)", ruby: "Ruby", php: "PHP (Packagist)", dart: "Dart (pub.dev)", elixir: "Elixir (Hex)", dotnet: ".NET (NuGet)", cocoapods: "CocoaPods", docker: "Docker images", conda: "Conda" }) as Record<string, string>,
};
