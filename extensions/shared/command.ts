/**
 * A slash command of a Pi-lot Pack extension. Pi runs a command also while the model works, and a page or question the
 * command opens would then be told by a notifier as a question from Pi: what the command draws is said to be the
 * extension's own, as its event `<source>:dialog` (`own-dialogs.ts`). Every command of the pack is registered here (`test/own-commands.test.mjs` finds any other).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { ownDialogs, type Bus } from "./own-dialogs.ts";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];

/** Registers `command` with Pi; nothing where Pi has no commands. */
export function registerCommand(pi: Partial<Pick<ExtensionAPI, "registerCommand">> & Bus, source: string, name: string, command: Command): void {
  pi.registerCommand?.(name, {
    ...command,
    handler: async (args, context) => {
      const own = ownDialogs(pi, context, source);
      try { await command.handler(args, own.context); } finally { own.end(); }
    },
  });
}
