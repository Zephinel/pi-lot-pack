/**
 * Every word of Super Footer: what the footer shows and what its notices say. English only for now; a
 * translation is one more object of type `Words`. How to write them: plain words, one word for one
 * thing. Module ids, setting keys, model
 * and branch names and the text other extensions send are not words of this file and are never translated.
 */
import type { Problem } from "./format.ts";

const trimDot = (value: string) => value.replace(/\.+$/, "");
const listAnd = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** The modules in a row that do not run here, as a sentence, or nothing. */
const notRunning = (placed: readonly string[]) => (placed.length === 1 ? `${placed[0]} is in a row, but it does not run here. ` : placed.length > 1 ? `${listAnd(placed)} are in a row, but they do not run here. ` : "");
const listOr = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);
const REPLACED = "Another extension replaced the footer with its own footer or Pi's. Pi shows only one footer. To restore Super Footer, turn off that extension's footer, then run /reload.";

/** A count of tokens as the footer shows it: 950, 1.2k, 48k, 1.2M, 12M. */
const tokens = (count: number): string => {
  if (count < 1000) return `${Math.round(count)}`;
  if (count < 10_000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
  if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  return `${Math.round(count / 1_000_000)}M`;
};

export const words = {
  units: {
    tokens,
    /** 0:42, 12:05: a turn's time. */
    seconds: (ms: number): string => { const total = Math.floor(ms / 1000); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`; },
    /** 12m, 1h 26m: a session's time. */
    minutes: (ms: number): string => { const total = Math.floor(ms / 60_000); return total < 60 ? `${total}m` : `${Math.floor(total / 60)}h ${total % 60}m`; },
    /** 14:32. */
    clock: (at: number): string => { const date = new Date(at); return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`; },
    /** 0.4%, 9.5%, 38%. */
    percent: (value: number): string => (value < 10 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`),
    /** $0.004, $1.84. */
    cost: (usd: number): string => `$${usd < 0.1 ? usd.toFixed(3) : usd.toFixed(2)}`,
  },
  modules: {
    context: {
      /** The percentage in its color; the full form adds `76k/200k` after it. */
      short: (percent: string) => `context ${percent}`,
      used: (tokens: string, window: string) => ` ${tokens}/${window}`,
      /** Right after a compaction, until the next answer. */
      unknown: "?",
    },
    thinking: { full: (level: string) => `thinking ${level}` },
    /** A full cell, then a cell filled 1/8 to 7/8 from the left; an empty cell is the track alone, `offTrack` where the track is not drawn. */
    contextBar: { full: "█", eighths: ["▏", "▎", "▍", "▌", "▋", "▊", "▉"], empty: " ", offTrack: "░" },
    model: { none: "no model" },
    git: {
      detached: "detached",
      staged: (count: number) => `+${count}`,
      modified: (count: number) => `~${count}`,
      untracked: (count: number) => `?${count}`,
      conflicts: (count: number) => `!${count}`,
      ahead: (count: number) => `⇡${count}`,
      behind: (count: number) => `⇣${count}`,
      /** Files changed in all, when the row is narrow. */
      changed: (count: number) => `●${count}`,
      dirty: "●",
    },
    activity: {
      tool: (name: string, count: number) => (count > 1 ? `${name} ×${count}` : name),
      running: (tools: readonly string[]) => `running ${tools.join(", ")}`,
      waiting: "waiting for the model",
      thinking: "thinking",
      writing: "writing",
      compacting: "compacting",
    },
    tokens: (input: string, output: string) => `↑${input} ↓${output}`,
    cache: { counts: (read: string, write: string) => `R${read} W${write}`, hit: (percent: string) => `hit ${percent}` },
    cost: { subscription: (cost: string) => `${cost} sub`, rate: (cost: string) => `${cost}/h` },
    subscription: "sub",
    contextLeft: { full: (tokens: string) => `${tokens} to compaction`, short: (tokens: string) => `${tokens} left` },
    compactions: (count: number) => (count === 1 ? "1 compaction" : `${count} compactions`),
    speed: (perSecond: number) => `${Math.round(perSecond)} tok/s`,
    /** While Pi writes: tokens guessed from characters, about four to a token. */
    speedNow: (perSecond: number) => `~${Math.round(perSecond)} tok/s`,
    turn: (count: number) => `turn ${count}`,
    elapsed: (time: string) => `this turn ${time}`,
    sessionTime: (time: string) => `session ${time}`,
    lines: { added: (count: number) => `+${count}`, removed: (count: number) => `−${count}` },
    operation: {
      rebase: (step: number, of: number) => `rebase ${step}/${of}`,
      rebasing: "rebase",
      merge: "merge",
      cherryPick: "cherry-pick",
      revert: "revert",
      bisect: "bisect",
    },
    worktree: (name: string) => `worktree ${name}`,
    pr: {
      number: (count: number) => `#${count}`,
      draft: "draft",
      checks: { passed: "checks passed", failed: "checks failed", running: "checks running" },
      mark: { passed: "✓", failed: "✗", running: "●" },
    },
    messages: (count: number) => (count === 1 ? "1 message" : `${count} messages`),
    version: (version: string) => `pi ${version}`,
    runtime: (name: string, version: string) => `${name} ${version}`,
    host: { remote: (name: string) => `ssh ${name}` },
    /** A command of the user's that runs only once allowed. */
    notAllowed: (name: string) => `${name} not allowed`,
  },
  /** A switch's value. */
  on: "on",
  off: "off",
  /** For items of other extensions hidden for lack of room. */
  more: (count: number) => `+${count}`,
  command: {
    description: "Change the footer or check what it shows",
    /** What each word after /super-footer does, in the list of completions. */
    arguments: {
      check: "Say in a notice what the footer reads and shows",
      web: "Open the settings page in the browser",
      preset: "Use a preset, with the changes saved in it",
    },
    unknownArgument: (argument: string) => `Super Footer has no command "${argument}". Use /super-footer, /super-footer check, /super-footer web or /super-footer preset <name>.`,
    unknownPreset: (name: string, names: readonly string[]) => (name ? `There is no preset named "${name}". Use one of ${names.join(", ")}.` : `Name a preset: ${names.join(", ")}.`),
  },
  /** The page of `/super-footer`. */
  menu: {
    title: "Super Footer",
    /** Above the rows when the file is not in use: a change cannot be saved over it. */
    notUsed: (file: string, why: string) => `${file} is not used because ${why}. Changes here are saved only if they make the file valid again.`,
    notSaved: (file: string, why: string) => `${file} was not saved because ${why}.`,
    /** The first page: which footer is in use. */
    inUse: "in use",
    presetsGroup: "Presets",
    everyGroup: "For every preset",
    customRow: { label: "Custom", help: "Your own footer, started empty or from a preset." },
    startTitle: "How should Custom start?",
    startFrom: (name: string) => ({ label: `From ${name}`, help: `A copy of ${name} as it is now, with your changes.` }),
    startEmpty: { label: "Empty", help: "Only items from other extensions. Add modules in the browser settings or the settings file." },
    effect: {
      rainbow: { label: "Rainbow", help: "Thinking levels high and above appear in rainbow colors." },
      flow: { label: "Flowing rainbow", help: "The rainbow flows while Pi works, faster at a higher thinking level. It needs Rainbow on." },
      shimmer: { label: "Shimmer", help: "A light passes over running tools and the writing status." },
      breath: { label: "Breath", help: "The waiting and compacting statuses fade in and out." },
      border: { label: "Moving border", help: "While Pi works, the lines above and below the input box flow in color." },
    },
    nerdFont: { label: "Nerd Font", auto: (now: string) => `auto, ${now}`, help: "Needed for round ends and arrows. Auto uses terminal symbols or Nerd Fonts." },
    /** A module's text color when it has none of its own. */
    asDefault: "default",
    effectChoice: { none: "none", rainbow: "rainbow", flow: "flowing rainbow", shimmer: "shimmer", breath: "breath" } as const,
    colorChoice: { red: "red", orange: "orange", yellow: "yellow", green: "green", cyan: "cyan", blue: "blue", purple: "purple", pink: "pink", gray: "gray" } as const,
    commands: { label: "Commands", allowed: (allowed: number, all: number) => `${allowed} of ${all} allowed`, help: "Your commands run without a permission check. Choose which ones can run." },
    commandsTitle: "Which of your commands can run?",
    commandHelp: (command: string, every: number) => `Runs ${command} every ${every} seconds, without a permission check.`,
    allowNotSaved: (file: string) => `That choice was not saved. Check ${file}, then try again.`,
    allowedGroup: "Allowed commands",
    askFirst: { label: "Ask before a new command runs", help: "When off, a new command runs at once and shows a notice." },
    layout: {
      /** In the preview, between the rows above the input box and those below it. */
      input: "input box",
    },
    check: { label: "Check", help: "What the footer reads and shows, and why an item is not shown." },
    /** Shown in place of the color set `pi`. */
    piTheme: "Pi theme",
    presets: {
      minimal: { label: "Minimal", help: "One row with the directory, branch, speed, context and model." },
      balanced: { label: "Balanced", help: "Two rows with the main modules. This is the default." },
      detailed: { label: "Detailed", help: "Three rows, one above the input box, with lines changed, PR and cost rate." },
      dashboard: { label: "Dashboard", help: "Three rows, one above the input box, with everything." },
    },
    moduleHelp: {
      cwd: "The directory, with your home as ~.",
      "git.branch": "The branch, or detached.",
      "git.status": "Staged, changed, new and conflicting files, and commits to push or pull.",
      session: "The session name, when it has one.",
      activity: "What Pi is doing now, including any running tools.",
      model: "The model.",
      thinking: "The thinking level, for a model that can think.",
      context: "How full the context is.",
      "context.bar": "How full the context is, as a bar of 10 cells.",
      tokens: "Tokens sent and received in the session.",
      cache: "Prompt cache reads and writes, and how much of the last prompt it served.",
      cost: "The cost of the session.",
      provider: "The provider of the model.",
      subscription: "sub, when the provider signs you in with a subscription (OAuth).",
      "context.left": "Tokens left before Pi compacts the context automatically.",
      compactions: "How many times the session was compacted.",
      "cost.rate": "The cost per hour, after the first 5 minutes.",
      speed: "How fast the model writes, in tokens per second. Live while it writes.",
      turn: "How many messages you sent in the session.",
      elapsed: "How long the turn has run, then how long the last turn took.",
      "session.time": "The time spent in this session. Pauses of more than 30 minutes do not count.",
      time: "The time of day.",
      "session.id": "The shortened session ID.",
      messages: "Count of your messages and Pi's in the session.",
      version: "Pi's version.",
      host: "The name of this computer. Shows ssh first when Pi runs over SSH.",
      container: "docker or podman, when Pi runs in a container.",
      runtime: "The project's Node, Python, Go or Rust version. Only in trusted projects.",
      "git.lines": "Lines added and removed since the last commit.",
      "git.state": "A rebase and its step, or a merge, cherry-pick, revert or bisect, until it is done.",
      "git.worktree": "The name of a linked worktree.",
      pr: "The branch's pull request and its checks, from gh. Only in trusted projects.",
    } as Readonly<Record<string, string>>,
    /** One of the user's own modules (`custom`). */
    customHelp: "A custom module from the settings file.",
    segmentHelp: "An item that another extension sends.",
    /** A status text of another extension as a module (`status.<key>`). */
    statusHelp: (key: string) => `The status text from another extension (key: ${key}).`,
  },
  /** The browser page: every word it shows comes from here, sent to the page with the footer. */
  web: {
    row: { label: "Open settings in browser", help: "Drag modules and pick colors in your browser. Changes save at once." },
    opened: (url: string) => `Super Footer opened its settings in your browser. If no page opened, open ${url}.`,
    notOpened: (url: string) => `Super Footer could not open your browser. Open ${url} to change the footer there.`,
    failed: "Super Footer could not start its settings page in the browser.",
    remote: "The settings page in the browser works only when Pi runs on this computer, not over SSH. Use /super-footer here.",
    noScreen: "The settings page in the browser closes when Pi ends, so this session cannot show it. Open Pi, then run /super-footer web.",
    title: "Super Footer",
    input: "Type a message",
    custom: "Custom",
    layout: "Layout",
    layoutHelp: "Drag a module to move it. Drop it on the module library to remove it from the rows.",
    library: "Module library",
    libraryHelp: "Every module. Drag one into a row to show it. A faded one is in the footer already. Drag it to move it.",
    libraryCountHelp: "Modules in the footer out of all available modules.",
    /** After the id `*`, which the page draws before it. */
    others: "other extensions",
    notPlacedNote: "Not in a row. Drag it into a row to show it.",
    othersHelp: "Where items from other extensions appear when not placed in a row. Drag to move.",
    /** In a module's tip: why it is where it is. */
    hiddenNote: "Hidden. Drag it into a row to show it.",
    noRoomNote: "In a row, but there is no room for it at this width.",
    emptyNote: "In a row, but it has nothing to show in this session right now.",
    sampleOffNote: "In a row, but it has nothing to show in this session right now. Turn on Show sample data to see it in the footer.",
    sampleNote: "Nothing to show in this session right now, so sample data is shown.",
    untrustedNote: "Sample data. This module runs only in projects that you trusted with /trust (then restart Pi).",
    othersNote: "No other extensions have items to show right now.",
    addAbove: "Add a row above the input box",
    addBelow: "Add a row below the input box",
    removeRow: "Remove row",
    removeRowTip: "Remove this row and its modules from the footer.",
    style: "Style",
    colors: "Colors",
    colorsHelp: "Each color set has dark and light versions to match Pi's theme.",
    effects: "Effects",
    effectsHelp: "Turn each effect on or off. Effects move only while Pi works, and only with true color.",
    rowGap: "Blank line between rows",
    rowGapHelp: "Keeps two rows apart. Line height is set in your terminal.",
    sampleData: "Show sample data",
    sampleDataHelp: "Draws modules with nothing to show right now as faded sample data. Turn this off to see the footer as your terminal shows it. This changes only this page.",
    padding: "Space around the text",
    paddingHelp: "Spaces on each side of each module's text (0, 1 or 2).",
    restore: "Restore defaults",
    restoreHelp: "Restores the default rows, style, colors and effects of this preset. You can undo it.",
    /** Undo of the page's last change: in the bar, and in the notice after a change. */
    undo: "Undo",
    undoHelp: "Undo the last change made on this page.",
    /** The page's own colors, from the bar: never the footer's. */
    pageTheme: "Page theme",
    pageThemeHelp: "Colors for this settings page only. The footer's colors do not change.",
    pageThemeAuto: "Follows Pi's theme (light or dark)",
    pageThemeKinds: { light: "Light", dark: "Dark" },
    pageThemeNames: { auto: "Auto", candy: "Candy", mint: "Mint", peach: "Peach", sky: "Sky", rose: "Rose", night: "Night", grape: "Grape", forest: "Forest", ocean: "Ocean", ember: "Ember" },
    restored: "Default settings restored.",
    rowRemoved: "Row and its modules removed from the footer.",
    movedOut: "Removed from the footer.",
    moduleRestored: "Module restored.",
    fill: "Fill",
    fillHelp: "Choose the background behind the text. Default gives a background only to connected modules.",
    fillNames: { default: "Default", text: "Text only", soft: "Soft", solid: "Solid" },
    /** In the drawer under the tile of a fill that is a block: the blocks' color. */
    fillColor: {
      name: "Fill color settings", open: "Show fill color settings", close: "Hide fill color settings",
      color: "Color", own: "Each its own",
      sliders: { saturation: "Saturation", lightness: "Lightness" } satisfies Record<import("./fill-color.ts").Slider, string>,
      restore: "Restore this color", restoreHelp: "Sets saturation and lightness back to 0.",
    },
    join: "Between modules",
    joinHelp: "What is between two modules next to each other.",
    joinGroups: { separate: "Separate", connected: "Connected" },
    connectedHelp: "The backgrounds of two modules touch. With Text only, modules stay separate. Shapes need a Nerd Font. Flat appears in any font.",
    joinNames: {
      space: "Space", line: "Line", dashed: "Dashed line", dot: "Dot", bullet: "Bullet", slash: "Slash", angle: "Angle", bar: "Bar",
      flat: "Flat", round: "Round", slant: "Slant", arrow: "Arrow", flame: "Flame", pixel: "Pixel", wave: "Wave", honeycomb: "Honeycomb",
    } satisfies Record<import("./skins.ts").Join, string>,
    endsOf: { outer: "Outer ends", inner: "Inner ends" } satisfies Record<import("./skins.ts").EndSide, string>,
    endsHelp: {
      outer: "The end of each block facing the edge of the screen. Blocks that touch have ends only on their outer sides. Shapes need a Nerd Font. Without one, they are flat. Flat and Fade appear in any font.",
      inner: "The end of each block facing the middle of the screen.",
    } satisfies Record<import("./skins.ts").EndSide, string>,
    /** The slants by their longer side: one end is the mirror of the other, so `/` at one is `\\` at the other. */
    endNames: {
      flat: "Flat", round: "Round", arrow: "Arrow", "slant-up": "Longer top", "slant-down": "Longer bottom", fade: "Fade",
    } satisfies Record<import("./skins.ts").End, string>,
    /** One module's own fill, over the footer's: the choices are the footer's, with this one in place of Default. */
    sameAsFooter: "Same as footer",
    moduleFillHelp: "Choose the background behind this module's text. Your choice replaces the footer's fill for this module only.",
    toneNames: { deep: "deep", light: "light" },
    allMoods: "All",
    search: "Search modules",
    noMatch: "No module matches your search.",
    contrast: "Text contrast",
    /** After a change that made a text color the user picked hard to read, and beside the contrast of such a module. */
    unreadable: {
      title: "Some text is hard to read",
      one: "With these settings, the text color that you chose for this module is too close to its background.",
      many: "With these settings, the text colors that you chose for these modules are too close to their backgrounds.",
      later: "You can also adjust the text color later in the settings of each module.",
      adjust: "Adjust to a readable color",
      adjustHelp: "Removes the text color that you chose. The default text color is used instead. It stays readable on any background.",
      keep: "Keep my text color",
      adjusted: "Text color adjusted.",
    },
    contrastHelp: "How well this module's text reads on its background. 4.5:1 or more is easy to read.",
    show: "Show",
    moduleColorHelp: "This module's text stays readable unless you choose a text color. Pi theme colors change with the theme. A rainbow uses its own colors.",
    effect: "Effect",
    effectHelp: "Choose an effect for this module. Your choice replaces the footer's effects for this module only. Effects move only while Pi works.",
    any: "Any color",
    piColors: "Pi theme colors",
    textColor: "Text color",
    textColorHelp: "The color of this module's text. Your choice is used directly, even if it is hard to read. A rainbow uses its own colors.",
    bold: "Bold",
    boldHelp: "Show this module's text in bold.",
    format: "Format",
    formatHelp: "What this module shows. Click a value below to add it, or type it in { }. Text in [ ] appears only when a value inside is not empty or 0. Put \\ before { } [ ] or \\ to show the character itself. Press Enter to save, or clear the field to use the default format.",
    formatEmpty: "Default format",
    /** What each value of a format is, by module, on its button beside `{name}` (`{left}` said nothing). */
    valueNames: {
      cwd: { path: "Folder, with ~", short: "Folder, shortened", name: "Folder name" },
      "git.branch": { branch: "Branch" },
      "git.status": { branch: "Branch", conflicts: "Files with conflicts", staged: "Staged files", modified: "Changed files", untracked: "New files", ahead: "Commits to push", behind: "Commits to pull" },
      session: { name: "Session name" },
      model: { id: "Model", provider: "Provider of the model" },
      thinking: { level: "Thinking level" },
      activity: { now: "Current activity", tools: "Running tools" },
      context: { percent: "Context used (%)", used: "Tokens used", window: "Context size" },
      "context.bar": { bar: "10-cell bar", percent: "Context used (%)" },
      tokens: { input: "Tokens sent", output: "Tokens received" },
      cache: { read: "Cache reads", write: "Cache writes", hit: "Cache hit rate" },
      cost: { amount: "Cost" },
      provider: { name: "Provider of the model" },
      subscription: { text: "Subscription mark" },
      "context.left": { left: "Tokens left before compaction" },
      compactions: { count: "Compactions" },
      "cost.rate": { rate: "Cost per hour" },
      speed: { speed: "Tokens per second" },
      turn: { count: "Messages you sent" },
      elapsed: { time: "Turn duration" },
      "session.time": { time: "Session duration" },
      time: { time: "Time of day" },
      "session.id": { id: "Session ID" },
      messages: { count: "Messages" },
      version: { version: "Pi version" },
      host: { name: "Computer name" },
      container: { name: "Container" },
      runtime: { name: "Runtime", version: "Version" },
      "git.lines": { added: "Lines added", removed: "Lines removed" },
      "git.state": { operation: "Rebase, merge or other step" },
      "git.worktree": { name: "Worktree name" },
      pr: { number: "Pull request number", draft: "Draft mark", checks: "Checks" },
    } as Readonly<Record<string, Readonly<Record<string, string>>>>,
    lines: "Warning thresholds",
    linesHelp: "Above the first percentage, the value turns yellow. Above the second, it turns red. The bar changes color at the same values. Press Enter to save.",
    warn: "Yellow above",
    error: "Red above",
    levels: "Effect for each thinking level",
    levelsHelp: "Choose an effect for each thinking level. Same as footer follows the Effects panel, where only high and above can have a rainbow. An effect chosen for the whole module applies to every level instead.",
    stateEffects: "Footer effects for this module",
    stateEffectsHelp: "Turn a footer effect on or off for this module only. Same as footer follows the Effects panel. An effect chosen above applies instead.",
    on: "on",
    off: "off",
    restoreModule: "Restore this module",
    backToStyle: "Back to Style",
    width: (columns: number) => `${columns} columns, as wide as your terminal`,
    saved: "Saved",
    closed: "This page is closed. Open it again from /super-footer in Pi.",
    lost: "Pi is not responding. Is it still open?",
    /** Pi answered, and did not take the change (each failure says what failed, never only that Pi is not responding). */
    notTaken: "That change was not saved.",
    /** Pi answered with something the page cannot read: whether it was saved is not known. */
    unreadAnswer: "The result could not be read. Reload this page to see the current settings.",
    refused: {
      unknown: "That change could not be applied.",
      othersStay: "* cannot be removed because items from other extensions appear there when not placed in a row. You can still move it.",
      tooMany: "You can have at most 3 rows.",
      lastRow: "The footer needs at least 1 row.",
      nothingToUndo: "There is no change to undo.",
      changedSince: "The settings changed in Pi or in the settings file after that change, so it cannot be undone.",
      rowsChanged: "The rows changed in Pi or in another window. This was not saved. Try again.",
    },
    /** The groups of the module library. */
    groups: { system: "System", git: "Git", session: "Session", model: "Model", context: "Context and cost", extensions: "Other extensions", custom: "Custom modules" },
    /** What a color set looks like, and where it comes from. */
    moods: { vivid: "Vivid", pastel: "Pastel", warm: "Warm", monochrome: "Monochrome" },
    sources: { own: "Super Footer colors", scheme: "Terminal color scheme", theme: "Pi theme colors" },
    notSaved: (why: string) => `That change was not saved because ${why}.`,
  },
  check: {
    title: "Super Footer check",
    settingsUsed: (file: string) => `Settings: ${file} is in use.`,
    settingsMissing: (file: string) => `Settings: there is no ${file}, so the default settings are in use.`,
    settingsProblem: (file: string, why: string, kept: boolean) => `Settings: ${file} is not used because ${why}. ${kept ? "The last good settings are in use." : "The default settings are in use."}`,
    settingsUnknown: (keys: readonly string[]) => (keys.length === 1
      ? `Setting that Super Footer does not know: ${keys[0]}.`
      : `Settings that Super Footer does not know: ${keys.join(", ")}.`),
    replaced: REPLACED,
    drawFailed: (why: string) => `The last frame failed, so the footer shows one plain line${why.trim() ? ` (${trimDot(why.trim())})` : ""}.`,
    trusted: (folder: string, runs: readonly string[]) => `${runs.length === 0 ? "No trusted project module runs here." : `${listAnd(runs)} ${runs.length === 1 ? "runs" : "run"} programs of this project here.`} Pi trusts ${folder}.`,
    notTrusted: (placed: readonly string[]) => `${notRunning(placed)}A project's own files can make gh and version managers run other programs. Because of that, pr and runtime run only in projects that you trusted with /trust. After /trust, restart Pi.`,
    gitFolderNotTrusted: (folder: string, placed: readonly string[]) => `${notRunning(placed)}Pi trusts this project, but not ${folder}, a git folder that it uses, so pr does not run. To let pr run, open Pi in a folder that holds it, run /trust there, then restart Pi.`,
    command: {
      line: (id: string, command: string, every: number, state: string) => `${id} (${command}, every ${every} seconds): ${state}`,
      notPlaced: "not in any row, so it does not run",
      notAllowed: "not allowed yet, so it does not run",
      noOutput: "runs, with no output yet",
      shows: (output: string) => `runs, shows "${output}"`,
    },
    noSegments: "No other extension sent an item.",
    segments: "Items that other extensions sent:",
    segmentsAt: (width: number) => `Items that other extensions sent, at the last width of ${width} columns:`,
    segment: (id: string, text: string, why: string | undefined) => `  ${id}: ${text}${why ? ` (not shown: ${why})` : ""}`,
    why: {
      hidden: "the settings hide it",
      noPlace: "no row names it and no row has *",
      noRoom: "not enough room at this width",
    },
    statuses: "Status texts of other extensions:",
    status: (name: string, text: string, why?: string) => `  ${name}: ${text}${why ? ` (not shown: ${why})` : ""}`,
  },
  notices: {
    settingsUsed: (file: string) => `Super Footer uses the new settings in ${file}.`,
    newSegments: (ids: readonly string[]) => (ids.length === 1
      ? `Super Footer now shows an item from another extension: ${ids[0]}.`
      : `Super Footer now shows items from other extensions: ${ids.join(", ")}.`),
    badSettings: (file: string, why: string, kept: boolean) =>
      `Super Footer did not use ${file} because ${why}. ${kept ? "It uses the last good settings." : "It uses the default settings."}`,
    unknownSettings: (file: string, keys: readonly string[]) => (keys.length === 1
      ? `Super Footer does not know this setting in ${file}: ${keys[0]}. It uses the others.`
      : `Super Footer does not know these settings in ${file}: ${keys.join(", ")}. It uses the others.`),
    commandWaits: (id: string, command: string, every: number) => `${id} runs ${command} every ${every} seconds without a permission check. It runs only after you allow it in /super-footer.`,
    commandRuns: (id: string, command: string, every: number) => `${id} now runs ${command} every ${every} seconds without a permission check. To stop it, remove it from the settings or turn it off in /super-footer.`,
    presetUsed: (name: string) => `Super Footer uses the ${name} preset.`,
    replaced: REPLACED,
  },
  /** Why a settings file was not used. */
  settings: {
    unreadable: "it cannot be read",
    notWritable: "the file or its folder is not writable",
    notJson: "it is not valid JSON",
    notObject: "it must be one JSON object",
    rows: "rows must be a list of 1 to 3 rows",
    row: (index: number) => `row ${index + 1} must have left and right as lists of module names, and above as true or false`,
    unknownModule: (name: string) => `there is no module named ${name}`,
    allOnce: "* can be in one place only",
    twice: (name: string) => `${name} can be in one place only`,
    hide: "hide must be a list of module names",
    priority: "priority must give each module a number from 0 to 100",
    rowGap: "rowGap must be true or false",
    sampleData: "sampleData must be true or false",
    effects: (names: readonly string[]) => `effects must give ${listOr(names)} as true or false`,
    padding: "padding must be 0, 1 or 2",
    ends: (sides: readonly string[], choices: readonly string[]) => `ends must give ${listAnd(sides)} one of ${listOr(choices)}`,
    fillColor: (colors: readonly string[], sliders: readonly string[], most: number) =>
      `fillColor can have only a color (${colors.join(", ")}), and ${listAnd(sliders)} as whole numbers from -${most} to ${most}`,
    styles: (effects: readonly string[], colors: readonly string[], blocks: readonly string[]) =>
      `styles must give each module only an effect (${effects.join(", ")}), a color and a text color (${colors.join(", ")}), a block (${blocks.join(", ")}), bold as true or false, and a format as text`,
    noOption: (id: string, key: string) => `${id} has no ${key} setting`,
    stateEffects: (id: string, names: readonly string[]) => `effects of ${id} must give ${listOr(names)} as true or false`,
    lines: (id: string) => `warn and error of ${id} must be numbers from 0 to 100, with warn lower than error`,
    levels: (levels: readonly string[], effects: readonly string[]) => `levels of thinking must give each level (${levels.join(", ")}) an effect (${effects.join(", ")})`,
    format: (id: string, problem: Problem, names: readonly string[]) => {
      const values = names.map((name) => `{${name}}`).join(", ");
      switch (problem.kind) {
        case "unknown": return `the format of ${id} uses {${problem.name}}, which ${id} does not have. ${names.length === 1 ? "Its value is" : "Its values are"} ${values}`;
        case "unclosed": return `the format of ${id} has a ${problem.mark} without a closing ${problem.mark === "{" ? "}" : "]"}`;
        case "stray": return `the format of ${id} has a ${problem.mark} without an opening ${problem.mark === "}" ? "{" : "["}`;
        case "emptyName": return `the format of ${id} has {} with no value name in it`;
        case "noValue": return `the format of ${id} shows no value. ${names.length === 1 ? "Use" : "Use at least one of"} ${values}`;
        case "tooLong": return `the format of ${id} is longer than ${problem.most} characters`;
      }
    },
    custom: "custom must give each name text or a command",
    customEntry: (name: string) => `custom.${name} must have text, or a command as a list of words with every from 5 to 86400 seconds. Names use a to z, 0 to 9 and -`,
    choice: (key: string, choices: readonly string[]) => `${key} must be one of ${choices.join(", ")}`,
    presets: (names: readonly string[]) => `presets must give changes only to ${names.join(", ")}`,
    start: "start must hold the changes that Custom started with, in the same format as a preset",
    inPreset: (name: string, why: string) => `in presets.${name}, ${why}`,
    inPresetStart: (name: string, why: string) => `in presets.${name}.start, ${why}`,
  },
};

export type Words = typeof words;
