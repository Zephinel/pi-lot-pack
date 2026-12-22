/**
 * A slash command of a Pi-lot Pack extension. Pi runs a command also while the model works, and a page or question the
 * command opens would then be told by a notifier as a question from Pi: what the command draws is said to be the
 * extension's own, as its event `<source>:dialog` (`own-dialogs.ts`). Every command of the pack is registered here (`test/own-commands.test.mjs` finds any other).
 *
 * Without a UI (`pi -p`, `--mode json`) Pi's `notify` does nothing, and a command would end without a word, also when
 * it changed nothing. What it answers is written to stderr there. stdout is the model's answer or the JSON lines, and
 * Pi sends any other output of an extension to stderr too.
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

import { ownDialogs, type Bus } from "./own-dialogs.ts";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];

/** Control characters but new lines and tabs: a notice can name a command that a model wrote, which must not steer the terminal. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** `context` as one whose notices are also written to stderr while the command runs, where Pi has no UI to show them. */
function answering<C extends ExtensionCommandContext>(context: C, running: () => boolean): C {
  if (context.hasUI !== false) return context;
  const notify: C["ui"]["notify"] = (message, type) => {
    context.ui.notify(message, type);
    if (running()) process.stderr.write(`${message.replace(CONTROL, "")}\n`);
  };
  return Object.create(context, { ui: { get: () => Object.create(context.ui, { notify: { value: notify } }) } }) as C;
}

/** Registers `command` with Pi; nothing where Pi has no commands. */
export function registerCommand(pi: Partial<Pick<ExtensionAPI, "registerCommand">> & Bus, source: string, name: string, command: Command): void {
  pi.registerCommand?.(name, {
    ...command,
    handler: async (args, context) => {
      let running = true;
      const own = ownDialogs(pi, answering(context, () => running), source);
      try { await command.handler(args, own.context); } finally { running = false; own.end(); }
    },
  });
}
