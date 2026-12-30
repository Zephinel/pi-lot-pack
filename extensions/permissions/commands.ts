/**
 * `/permissions` and its few subcommands. A command is an entry point, not a second user
 * interface: it takes effect at once and says in one line what changed, through `notify`, so the
 * result is visible in every mode. All wording comes from `copy.ts`.
 */
import { realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import type { AuditLog } from "../../src/permissions/audit-log.ts";
import type { Level } from "../../src/permissions/evaluate/types.ts";
import { directoryRisk, hasControl } from "../../src/permissions/rules/directories.ts";
import type { RulesStore } from "../../src/permissions/rules/store.ts";
import { notSavedOf } from "../../src/permissions/storage/document.ts";
import type { Layout } from "../../src/permissions/storage/layout.ts";
import { HELP, LEVELS, problemText, statusText, text } from "./copy.ts";
import { fromHome } from "../shared/paths.ts";
import { hold } from "../shared/screen.ts";
import type { DiagnosticsControl } from "./pages/diagnostics.ts";

export interface CommandContext {
  cwd: string;
  hasUI: boolean;
  mode?: string;
  ui: {
    notify(message: string, type?: "info" | "warning" | "error"): void;
    confirm?(title: string, message: string): Promise<boolean>;
    select?(title: string, options: string[]): Promise<string | undefined>;
  };
}

export interface CommandDependencies {
  rules: RulesStore;
  log: AuditLog;
  home: string;
  /** The temporary directories, resolved. */
  temporary: () => readonly string[];
  /** Where the saved settings are, for the copy an import keeps. */
  layout: Layout;
  /** Opens the settings page, or one part of it. Absent where no page can be shown. */
  open?: (context: CommandContext, start?: "tools" | "log" | "delegate" | "diagnostics" | "export") => Promise<void>;
  /** Approve for me, said in lines: its state, the comparison and this session's cost. */
  describeDelegate?: () => Promise<string>;
  /** Commands that name only the folders, allowed for this session by an answer where no sandbox runs. */
  sessionFolders?: { allowed(): { folders: boolean; sandbox: boolean }; forget(): Promise<void> };
  /** Whether commands run in the sandbox in You Shall Pass; `enabled`: the sandbox is on. */
  passSandbox?: { on(): boolean; enabled(): boolean; running(): boolean; used(): boolean; set(on: boolean, session: boolean): Promise<"saved" | "not-saved" | "changed"> };
  /** Permission diagnostics: off until the user turns them on. */
  diagnostics?: DiagnosticsControl;
}

/** A directory as the user or a file writes it, as the one it is: `~` opened, links followed as far as the path exists. */
export function resolvePath(cwd: string, typed: string, home: string): string {
  const path = resolve(cwd, typed === "~" ? home : typed.startsWith("~/") ? `${home}/${typed.slice(2)}` : typed);
  // Where the end of the path does not exist yet, the part that does is still followed through its links.
  for (let existing = path, rest = ""; ; rest = `/${basename(existing)}${rest}`, existing = dirname(existing)) {
    try { return (realpathSync.native(existing).replace(/\/$/, "") + rest) || "/"; } catch { if (dirname(existing) === existing) return path; }
  }
}

/** Adds a directory Pi may work in. Returns the one line that says what happened. */
/** A yes-or-no question, in the extension's one view in the terminal (`screen.ts`), else Pi's own; no when it cannot be asked. */
async function confirm(context: CommandContext, title: string, body: string): Promise<boolean> {
  const shown = hold(context);
  try { return (await shown.context.ui.confirm?.(title, body)) === true; } finally { shown.end(); }
}

export async function trustDirectory(context: CommandContext, dependencies: Pick<CommandDependencies, "rules" | "home" | "temporary">, typed: string, access: "read-and-change" | "read-only"): Promise<string> {
  if (hasControl(typed)) return text.trust.notOneLine;
  const path = resolvePath(context.cwd, typed, dependencies.home);
  const risk = directoryRisk(path, dependencies.home, dependencies.temporary(), dependencies.rules.current().rules.pi?.folder);
  if (risk === "refuse") return text.trust.tooBroad(path);
  // A refusal that still holds for it, of a directory around it or of this very one in another place, keeps it refused:
  // say so instead of promising what will not happen, and say where that refusal is kept.
  const refusal = () => dependencies.rules.current().entries.flatMap((entry) => {
    if (entry.rule.type !== "directory" || entry.rule.access !== "blocked") return [];
    const refused = resolvePath(context.cwd, entry.rule.path, dependencies.home);
    return path === refused || path.startsWith(`${refused}/`) ? [refused] : [];
  })[0];
  if (risk === "confirm") {
    // Asking would change nothing while the refusal holds; nothing is kept that would let Pi in, unasked, once it goes.
    const before = refusal();
    if (before) return text.trust.stillRefused(path, before, true, false);
    const agreed = context.hasUI && context.ui.confirm ? await confirm(context, text.trust.confirmTitle, text.trust.confirmBody(path, access)) : false;
    if (!agreed) return text.trust.notAdded(path, context.hasUI);
  }
  const result = await dependencies.rules.apply({ kind: "add", scope: "global", rule: { type: "directory", path, access } });
  const still = refusal();
  if (still) return text.trust.stillRefused(path, still, result.saved);
  return text.trust.added(path, access, result.saved);
}

export { completions } from "./command-completions.ts";

/** The options each command reads. */
const OPTIONS: Record<string, readonly string[]> = { level: ["--session", "--yes"], "pass-sandbox": ["--session"], trust: ["--read-only"], import: ["--yes"] };

export async function runCommand(input: string, context: CommandContext, dependencies: CommandDependencies): Promise<void> {
  const { rules, log, home } = dependencies;
  const say = (message: string, type: "info" | "warning" | "error" = "info") => context.ui.notify(message, type);
  const status = () => statusText(rules.current(), log.summary(), dependencies.sessionFolders?.allowed());
  // Pi gives everything after the command's name, also the lines below it: several commands pasted at once would be read as one.
  if (hasControl(input.trim())) return say(text.command.notOneLine, "warning");
  const words = input.trim().split(/\s+/).filter(Boolean);
  const command = words.shift() ?? "";
  const flags = new Set(words.filter((word) => word.startsWith("--")));
  const values = words.filter((word) => !word.startsWith("--"));

  // An option that the command does not read would otherwise stay in a path or be ignored without a word.
  const read = Object.hasOwn(OPTIONS, command) ? OPTIONS[command]! : [];
  const other = [...flags].find((flag) => !read.includes(flag));
  if (other && (command === "help" || Object.hasOwn(OPTIONS, command) || text.commands.some((item) => item.label === command))) return say(text.command.unknownOption(command, other), "warning");
  if (command === "") return context.hasUI && dependencies.open ? dependencies.open(context) : say(status());
  if (command === "help") return say(HELP);

  if (command === "level") {
    const level = values[0] as Level | undefined;
    if (!level || !LEVELS.includes(level)) return say(text.command.chooseOne(LEVELS), "warning");
    // Confirmed once; where nobody can be asked, only an explicit word turns it on.
    if (level === "pass" && level !== rules.current().rules.level && !flags.has("--yes")) {
      if (!context.hasUI || !context.ui.confirm) return say(text.command.passNeedsYes, "warning");
      if (!await confirm(context, text.setup.passTitle, text.setup.passBody(dependencies.passSandbox?.used() === true))) return say(text.command.passCancelled);
    }
    const session = flags.has("--session");
    const result = await rules.apply({ kind: "level", level, session });
    return say(text.command.levelSet(level, session, result.saved, rules.current().sessionLevel));
  }
  if (command === "pass-sandbox" && dependencies.passSandbox) {
    const { passSandbox } = dependencies;
    const word = values[0];
    if (word !== undefined && word !== "on" && word !== "off") return say(text.command.chooseOne(["on", "off"]), "warning");
    const on = word === undefined ? !passSandbox.on() : word === "on";
    const session = flags.has("--session");
    const saved = await passSandbox.set(on, session) === "saved";
    return say(text.command.passSandboxSet(on, session, saved, passSandbox.enabled(), passSandbox.running()), saved ? "info" : "warning");
  }
  if (command === "forget") {
    await rules.apply({ kind: "forget" });
    await dependencies.sessionFolders?.forget();
    return say(text.command.forgotten);
  }
  if (command === "trust" || command === "untrust") {
    // A path may contain spaces: it is everything after the command, without the option and without quotes around it.
    const rest = input.trim().replace(/^\S+\s*/, "").replace(/(^|\s)--read-only(?=\s|$)/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2");
    const typed = rest || context.cwd;
    if (command === "trust") return say(await trustDirectory(context, dependencies, typed, flags.has("--read-only") ? "read-only" : "read-and-change"));
    const path = resolvePath(context.cwd, typed, home);
    const before = rules.current().rules.directories.length;
    for (const scope of ["session", "project", "global"] as const) await rules.apply({ kind: "remove", scope, rule: { type: "directory", path, access: "read-and-change" } });
    return say(rules.current().rules.directories.length < before ? text.command.untrusted(path) : text.command.notListed(path));
  }
  if (command === "export" || command === "import") {
    const transfer = await import("./transfer.ts");
    // A path may contain spaces: it is everything after the command, without the option and without quotes around it.
    const typed = input.trim().replace(/^\S+\s*/, "").replace(/(^|\s)--yes(?=\s|$)/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2");
    if (command === "export") {
      const file = resolvePath(context.cwd, typed || text.transfer.defaultFile, home);
      return transfer.writeExport(file, rules.current(), text.transfer.defaultFile).then((written) => say(text.transfer.exported(written, transfer.dated(rules.current()))), (error: unknown) => say(text.transfer.notWritten(file, notSavedOf(error) === "denied"), "warning"));
    }
    if (!typed) return say(text.transfer.whichFile, "warning");
    const file = resolvePath(context.cwd, typed, home);
    const content = await transfer.readImport(file);
    if (content === undefined) return say(text.transfer.notRead(file), "warning");
    // What the question will list, from the files as they are now: anything else by the time it is answered stops the import.
    rules.checkStale(true);
    const seen = rules.seen();
    const plan = transfer.planImport(rules.current(), content, home, (path) => resolvePath(context.cwd, path, home), file);
    if (plan === "not-json") return say(text.transfer.notJson(file), "warning");
    if (!plan) return say(text.transfer.notRules(file), "warning");
    if ("unreadable" in plan) return say(text.transfer.unreadable(file, plan.unreadable.map((problem) => problemText(problem, home))), "warning");
    if (!plan.changes.length) return say(`${text.transfer.same(file)}${text.transfer.leftOut(plan.refused)}`);
    // Where nobody can be asked, a file is taken only on an explicit word, whatever it changes.
    if (!flags.has("--yes")) {
      if (!context.hasUI || !context.ui.confirm) return say(text.transfer.needsYes(plan.looser), "warning");
      if (plan.looser.length && !await confirm(context, text.transfer.confirmTitle, text.transfer.confirmBody(plan.looser))) return say(text.transfer.cancelled);
    }
    const copies = await transfer.backup(dependencies.layout, new Date().toISOString().replace(/[:.]/g, "-"));
    if (!Array.isArray(copies)) return say(text.transfer.notCopied(copies.failed), "warning");
    const { saved, changed } = await transfer.applyImport(rules, plan, seen);
    if (changed) return say(text.transfer.changed(file), "warning");
    return say(`${text.transfer.imported(file, transfer.done(plan), copies, saved)}${text.transfer.leftOut(plan.refused)}`, saved ? "info" : "warning");
  }
  if (command === "delegate") {
    // Stopping needs no question; starting does, and that question needs a screen.
    if (values[0] === "off") {
      const saved = (await rules.apply({ kind: "delegate", settings: { answering: undefined } })).saved;
      return say(`${text.delegate.stopped}${saved ? "" : ` ${text.page.settingNotSaved}`}`, saved ? "info" : "warning");
    }
    if (values.length) return say(text.delegate.needsScreen, "warning");
    if (context.hasUI && dependencies.open) return dependencies.open(context, "delegate");
    return say((await dependencies.describeDelegate?.()) ?? text.delegate.state(rules.current().delegate));
  }
  if (command === "diagnostics" && dependencies.diagnostics) {
    const { diagnostics } = dependencies;
    const words = text.diagnostics;
    const { on, bytes, folder } = diagnostics.state();
    const word = values[0];
    if (word === undefined && context.hasUI && dependencies.open) return dependencies.open(context, "diagnostics");
    if (word === undefined || word === "status") return say((await import("./pages/diagnostics.ts")).stateOf(diagnostics, home));
    if (word === "off") {
      const saved = await diagnostics.turnOff();
      return say(saved ? words.turnedOff(bytes) : words.offHereOnly, saved ? "info" : "warning");
    }
    if (word === "on") {
      if (on) return say((await import("./pages/diagnostics.ts")).stateOf(diagnostics, home));
      if (!diagnostics.canTurnOn()) return say(words.needsTerminal, "warning");
      if (!await confirm(context, words.consentTitle, words.consentBody(fromHome(folder, home)))) return say(words.cancelled);
      const saved = await diagnostics.turnOn();
      return say(saved ? words.turnedOn : words.notTurnedOn, saved ? "info" : "warning");
    }
    // Its questions and its wait are pages, which only the terminal shows; elsewhere it says so.
    if (word === "export") return diagnostics.canTurnOn() && dependencies.open ? dependencies.open(context, "export") : say(words.export.needsTerminal, "warning");
    if (word !== "clear") return say(text.command.chooseOne(Object.keys(words.words)), "warning");
    if (bytes === 0) return say(words.nothing);
    if (!context.hasUI || !context.ui.confirm) return say(words.notAsked, "warning");
    if (!await confirm(context, words.removeTitle(bytes), words.removeBody(on))) return;
    const done = await diagnostics.clear();
    return say(done ? words.removed : words.notRemoved, done ? "info" : "warning");
  }
  if ((command === "tools" || command === "log") && context.hasUI && dependencies.open) return dependencies.open(context, command);
  if (command === "tools") {
    const lines = rules.current().tools.map((rule) => text.command.toolLine(rule.tool, rule.decision));
    return say([text.command.toolsHeading, ...(lines.length ? lines : [text.command.none])].join("\n"));
  }
  if (command === "log") {
    const lines = [...await log.latest(20)].reverse().map((entry) => `  ${text.page.log.line(entry)}`);
    return say([text.command.logHeading, ...(lines.length ? lines : [text.command.logNone])].join("\n"));
  }
  say(text.command.unknown(command), "warning");
  say(status());
}
