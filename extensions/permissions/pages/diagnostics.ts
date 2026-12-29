/**
 * `/permissions`, permission diagnostics: whether they are collected, how much is kept, and deleting it. Nothing is
 * collected before the user agreed to what is saved, each time it is turned on; only the terminal can ask that, as what
 * answers elsewhere may be a program.
 */
import { asSetting, type Dialogs } from "../../shared/dialog.ts";
import { fromHome } from "../../shared/paths.ts";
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
}

const words = text.diagnostics;
export const stateOf = (control: DiagnosticsControl, home: string): string => { const { on, bytes, folder, paused, lost } = control.state(); return words.state(on, bytes, fromHome(folder, home), paused, lost); };

export async function openDiagnostics(context: { ui: { notify(message: string, type?: "info" | "warning" | "error"): void } }, ui: Dialogs<Seen>, control: DiagnosticsControl, home: string): Promise<void> {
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
      } }],
      actions: bytes !== 0 ? [{ id: "clear", label: words.remove, opens: true as const, act: async () => {
        await ui.ask(() => ({ title: `${words.removeTitle(bytes)}\n\n${words.removeBody(on)}`, actions: [
          { id: "yes", label: words.yes, removes: true, act: async () => { const done = await control.clear(); say(done ? words.removed : words.notRemoved, done); } },
          { id: "cancel", label: words.cancel },
        ], cursor: "cancel" }));
      } }] : [],
    };
  });
}
