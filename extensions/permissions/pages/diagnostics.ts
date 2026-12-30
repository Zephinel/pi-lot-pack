/**
 * `/permissions`, permission diagnostics: whether they are collected, what is kept, copying and deleting it. Nothing is
 * collected before the user agreed to what is saved, each time it is turned on; only the terminal can ask that, as what
 * answers elsewhere may be a program.
 */
import { asSetting, type Dialogs } from "../../shared/dialog.ts";
import { fromHome } from "../../shared/paths.ts";
import type { Exported } from "../../../src/permissions/diagnostics/export.ts";
import type { Statistics } from "../../../src/permissions/diagnostics/statistics.ts";
import type { StatisticsPage } from "../diagnostics-copy.ts";
import { text } from "../copy.ts";
import type { Seen } from "./main.ts";

export interface DiagnosticsControl {
  /** `bytes`: how much is kept; `undefined` when that cannot be read. `paused`: `unknown` when it cannot be read whether it is on; `on` then only means that it can be. */
  state(): { on: boolean; bytes: number | undefined; folder: string; paused?: "full" | "unwritable" | "unknown"; lost: number };
  /** Whether this session can ask the user in Pi's terminal. */
  canTurnOn(): boolean;
  /** False when it could not be saved: it is then still off. */
  turnOn(): Promise<boolean>;
  /** False when it could not be saved: it is then off in this window only. */
  turnOff(): Promise<boolean>;
  /** False when anything of it is still there. */
  clear(): Promise<boolean>;
  /** Counts what is saved, from the files. Throws when they cannot be read, or were deleted meanwhile. */
  statistics(signal: AbortSignal): Promise<Statistics>;
  /** The folder that an export's own is made in, itself and not a link to it. */
  exportsTo(): string;
  /** `into`: the folder that the user agreed to. */
  export(into: string, signal: AbortSignal): Promise<Exported>;
  /** Opens a folder in the computer's file manager: false when that failed, `missing` when it is not there. */
  open(folder: string): Promise<boolean | "missing">;
}

const words = text.diagnostics;
export const stateOf = (control: DiagnosticsControl, home: string): string => { const { on, bytes, folder, paused, lost } = control.state(); return words.state(on, bytes, fromHome(folder, home), paused, lost); };

interface Context { ui: { notify(message: string, type?: "info" | "warning" | "error"): void; custom?: unknown } }

/** Waits for `work` in a view of its own; Esc stops it. */
async function waitFor<T>(context: Context, message: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let close = (): void => undefined;
  if (typeof context.ui.custom === "function") (await import("../../shared/prompt-view.ts")).showThinking(context.ui, words.row, "", message, words.statistics.stopKey, () => stop.abort(), (closing) => { close = closing; });
  try { return await work(stop.signal); } finally { close(); }
}

/** Counted once, when it is opened; each tab shows a part of it. */
async function openStatistics(context: Context, ui: Dialogs<Seen>, control: DiagnosticsControl, home: string): Promise<void> {
  let stopped = false;
  const found = await waitFor(context, words.statistics.reading, async (signal) => { try { return await control.statistics(signal); } finally { stopped = signal.aborted; } }).catch((error: unknown) => ((error as Error).name === "Linked" ? "linked" as const : undefined));
  if (stopped) return;
  if (!found || found === "linked") return context.ui.notify(found ? words.statistics.linked : words.statistics.failed, "warning");
  await ui.list((_seen, tab) => ({ title: [words.statistics.title, "", ...(tab === "files" ? [stateOf(control, home), words.statistics.limit, ""] : []), words.statistics.page(tab as StatisticsPage, found)].join("\n") }), { tabs: () => words.statistics.tabs });
}

async function openThe(context: Context, control: DiagnosticsControl, folder: string, home: string): Promise<void> {
  const opened = await control.open(folder);
  if (opened !== true) context.ui.notify(opened === "missing" ? words.folder.none(fromHome(folder, home)) : words.folder.notOpened(folder), "warning");
}

/** Exports what is saved, after the user agreed to what the copy holds. Only the terminal can ask that, as for turning them on. */
export async function openExport(context: Context, ui: Dialogs<Seen>, control: DiagnosticsControl, home: string): Promise<void> {
  if (!control.canTurnOn()) return context.ui.notify(words.export.needsTerminal, "warning");
  const { bytes } = control.state();
  if (bytes === 0) return context.ui.notify(words.export.failed("nothing"));
  const into = control.exportsTo();
  const agreed = await ui.ask(() => ({ title: `${words.export.title}\n\n${words.export.body(fromHome(into, home), bytes)}`, actions: [{ id: "agree", label: words.export.agree }, { id: "cancel", label: words.cancel }], cursor: "cancel" }));
  if (agreed !== "agree") return;
  const made = await waitFor(context, words.export.working, (signal) => control.export(into, signal));
  if ("failed" in made) return context.ui.notify(words.export.failed(made.failed, made.left && fromHome(made.left, home)), made.failed === "stopped" && !made.left ? "info" : "warning");
  await ui.ask(() => ({ title: words.export.done({ ...made, folder: fromHome(made.folder, home) }), actions: [{ id: "open", label: words.export.open, act: () => openThe(context, control, made.folder, home) }, { id: "close", label: words.export.close }] }));
}

export async function openDiagnostics(context: Context, ui: Dialogs<Seen>, control: DiagnosticsControl, home: string): Promise<void> {
  const say = (message: string, good = true) => context.ui.notify(message, good ? "info" : "warning");
  await ui.list(() => {
    const { on, bytes, folder } = control.state();
    return {
      title: [words.about, "", stateOf(control, home)].join("\n"),
      items: [{ id: "on", onOff: true as const, label: words.onOff(on), column: asSetting(words.settings.on, words.onOff(on)), ...(on ? {} : { opens: true as const }), act: async () => {
        if (on) { const saved = await control.turnOff(); return say(saved ? words.turnedOff(control.state().bytes) : words.offHereOnly, saved); }
        if (!control.canTurnOn()) return say(words.needsTerminal, false);
        await ui.ask(() => ({ title: `${words.consentTitle}\n\n${words.consentBody(fromHome(folder, home))}`, actions: [
          { id: "agree", label: words.agree, act: async () => { const saved = await control.turnOn(); say(saved ? words.turnedOn : words.notTurnedOn, saved); } },
          { id: "cancel", label: words.cancel },
        ], cursor: "cancel" }));
      } }, { id: "statistics", label: words.statistics.label, description: words.statistics.help, opens: true as const, act: () => openStatistics(context, ui, control, home) }],
      actions: [{ id: "open", label: words.folder.open, act: () => openThe(context, control, folder, home) }, ...(bytes !== 0 ? [{ id: "export", label: words.export.label, opens: true as const, act: () => openExport(context, ui, control, home) }, { id: "clear", label: words.remove, opens: true as const, act: async () => {
        await ui.ask(() => ({ title: `${words.removeTitle(bytes)}\n\n${words.removeBody(on)}`, actions: [
          { id: "yes", label: words.yes, removes: true, act: async () => { const done = await control.clear(); say(done ? words.removed : words.notRemoved, done); } },
          { id: "cancel", label: words.cancel },
        ], cursor: "cancel" }));
      } }] : [])],
    };
  });
}
