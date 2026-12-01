/**
 * `/permissions`, Approve for me: whether it answers for the user, and with which model. Nothing
 * is sent before the user agreed, once, to what is sent and to whom; the agreement is the switch, written whole
 * by the one question, and removed to switch it off. Pi's own dialogs only.
 */
import { BARS, type DelegateSettings } from "../../../src/permissions/delegate/settings.ts";
import { SENDS } from "../../../src/permissions/delegate/state.ts";
import type { RulesStore } from "../../../src/permissions/rules/store.ts";
import { text } from "../copy.ts";
import type { Spent } from "../delegate.ts";
import { asSetting, type Acted, type Dialogs, type Option } from "../../shared/dialog.ts";
import type { Seen } from "./main.ts";

export interface DelegateContext {
  ui: {
    select(title: string, options: string[]): Promise<string | undefined>;
    notify(message: string, type?: "info" | "warning" | "error"): void;
  };
  modelRegistry?: { getAvailableOfType?(type: "classifier"): Promise<readonly { provider: string; id: string }[]> };
}

export interface DelegatePageDependencies {
  rules: RulesStore;
  spent: () => Spent;
  notSaved: string;
}

const words = text.delegate;

/** The state and this session's cost: the page's heading, and the command's answer without a screen. */
export async function describeDelegate(dependencies: Pick<DelegatePageDependencies, "rules" | "spent">): Promise<{ lines: string[] }> {
  const settings = dependencies.rules.current().delegate;
  if (!settings.answering) return { lines: [words.state(settings)] };
  return { lines: [words.state(settings), "", words.session(dependencies.spent())] };
}

export async function openDelegate(context: DelegateContext, ui: Dialogs<Seen>, dependencies: DelegatePageDependencies): Promise<void> {
  const { rules } = dependencies;
  const current = () => rules.current().delegate;
  /** Saves the fields an action sets, and only those, from what was shown: what another Pi window chose meanwhile stays. */
  const save = async (settings: Partial<DelegateSettings>, seen: Seen): Promise<Acted> => {
    const result = await rules.apply({ kind: "delegate", settings }, seen.rules);
    if (result.changed) return "changed";
    if (!result.saved) context.ui.notify(dependencies.notSaved, "warning");
  };
  const available = async () => { try { return (await context.modelRegistry?.getAvailableOfType?.("classifier")) ?? []; } catch { return []; } };

  /** Which model: a question of its own, which keeps nothing. */
  async function pickModel(): Promise<{ provider: string; model: string } | undefined> {
    const models = await available();
    if (!models.length) { context.ui.notify(words.noModel, "warning"); return undefined; }
    const picked = await ui.ask(() => ({ title: words.whichModel, actions: models.map((model, place) => ({ id: `${place}`, label: `${model.provider}/${model.id}` })) }));
    const model = picked === undefined ? undefined : models[Number(picked)];
    return model && { provider: model.provider, model: model.id };
  }

  /**
   * The one question before anything is sent: what answering means, and all that is sent then and to whom,
   * as the question shows it. Agreeing writes the agreement whole, which switches it on. Named by the model it answers
   * with: another window choosing another model meanwhile changes the question.
   */
  async function agree(model: { provider: string; model: string }): Promise<void> {
    await ui.ask((seen) => {
      const turningOn = !current().answering;
      // After an update that changed what is sent, Cancel says no to the new list: the old agreement goes, and with it
      // the line that says it changed.
      const stale = current().changed !== undefined;
      return {
        title: words.consent(model.provider, model.model, turningOn),
        actions: [
          { id: "agree", label: turningOn ? words.agree : words.agreeChange, act: () => save({ answering: { ...model, sends: SENDS } }, seen) },
          { id: "cancel", label: words.cancel, ...(stale ? { act: () => save({ answering: undefined }, seen) } : {}) },
        ],
      };
    });
  }

  await ui.list(async (seen) => {
    const settings = current();
    const { lines } = await describeDelegate(dependencies);
    const models = await available();
    const on = settings.answering !== undefined;
    // Every setting a row with its name and value, the switch first, and what it is for under the list.
    const setting = (id: string, name: string, label: string, description: string, act: () => Promise<Acted>, opens = false): Option => ({ id, label, act, column: asSetting(name, label), description, ...(opens ? { opens: true as const } : {}) });
    return {
      title: [words.about, "", ...lines, ...(!on && !models.length ? ["", words.noModel] : [])].join("\n"),
      items: [
        // With no model to choose from, there is nothing to switch on: the page says why, and the row does nothing.
        ...(!on && !models.length ? [] : [{ onOff: true as const, ...setting("mode", words.settings.mode, words.mode(on), words.modeHelp, async () => {
          if (on) return save({ answering: undefined }, seen);
          // The model agreed to before an update, or the only one there is: the question names it at once.
          const before = settings.changed && models.find((item) => item.provider === settings.changed!.provider && item.id === settings.changed!.model);
          const model = before ? { provider: before.provider, model: before.id } : models.length === 1 ? { provider: models[0]!.provider, model: models[0]!.id } : await pickModel();
          if (model) await agree(model);
        }, !on) }]),
        setting("bar", words.settings.bar, words.bar(settings.bar), words.barHelp, async () => {
          await ui.ask((asked) => ({ title: words.barTitle, actions: BARS.map((bar) => ({ id: bar, label: words.barWords[bar], act: () => save({ bar }, asked) })), cursor: current().bar }));
        }, true),
        { onOff: true as const, ...setting("show", words.settings.show, words.show(settings.quiet !== true), words.showHelp, () => save({ quiet: !settings.quiet }, seen)) },
        // The model is part of the agreement: shown while it answers, and changed through the same question.
        ...(settings.answering ? [setting("model", words.settings.model, words.model(`${settings.answering.provider}/${settings.answering.model}`), words.modelHelp, async () => {
          const model = await pickModel();
          if (model) await agree(model);
        }, true)] : []),
      ],
    };
  });
}
