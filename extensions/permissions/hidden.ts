/**
 * Where passwords and keys are kept from the model that does the work. A value is replaced before a message is
 * written to the conversation, so what compaction and the session file read holds only the word; each request and each
 * summary is looked over once more, for what reaches them another way (the system prompt, a message sent while idle, the
 * user's own `!` command, a session from before). A tool gets the value back last of all, after the permission gate,
 * which holds its own copy of the input: the gate, its questions, the log and Approve for me only ever see the word.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { hideMessage, hideValue, learnEnvironment, refusalFor, restoreInput } from "../../src/redact/hidden.ts";
import { toModel } from "./model-copy.ts";

/** These hand their text to a model or run calls of their own, which come through `tool_call` one by one. */
const PASSED_ON = new Set(["codemode", "subagent"]);
const COMMANDS = new Set(["bash", "powershell"]);

type Message = { role?: string };

export function hideValues(pi: ExtensionAPI, env: Readonly<Record<string, string | undefined>> = process.env) {
  // The assistant's own messages stay: its signatures cover them, and a word in them is already a word.
  pi.on("message_end", (event) => {
    const message = event.message as Message;
    if (message.role === "assistant") return undefined;
    const hidden = hideValue(event.message);
    return hidden === event.message ? undefined : { message: hidden };
  });
  // A summary is its own request, with no event of its own: its messages are looked over here, as Pi reads them after this.
  pi.on("session_before_compact", (event) => {
    const preparation = event.preparation as unknown as Record<string, unknown>;
    for (const key of ["messagesToSummarize", "turnPrefixMessages", "previousSummary"]) if (preparation[key] !== undefined) preparation[key] = hideValue(preparation[key]);
    return undefined;
  });
  pi.on("session_before_tree", (event) => {
    // Pi keeps its own reference to this list, so its places change; the entries are the session's own, and stay.
    const entries = event.preparation.entriesToSummarize;
    entries.forEach((entry, index) => { entries[index] = hideValue(entry); });
    return undefined;
  });

  return {
    /** When a session starts, not when the extension loads, which reads only the tool sets' file. */
    learn(cwd: string): void {
      const home = homedir();
      const at = (value: string) => (value === "~" ? home : value.startsWith("~/") ? join(home, value.slice(2)) : value);
      learnEnvironment(env, (value) => home.includes(value) || cwd.includes(value) || existsSync(resolve(cwd, at(value))) || existsSync(resolve(home, value)));
    },
    /** What a request says, looked over. The same list comes back when nothing changed, so a provider's cached prefix stays. */
    request<T extends readonly unknown[]>(messages: T): T {
      const looked = messages.map((message) => hideMessage(message));
      return looked.some((message, index) => message !== messages[index]) ? looked as unknown as T : messages;
    },
    /** Asked first: a call that cannot use its words stops here, with the reason for the model, before anyone is asked about it. */
    check(event: { toolName: string; input?: unknown }): { block: true; reason: string } | undefined {
      if (PASSED_ON.has(event.toolName)) return undefined;
      const refusal = refusalFor(event.input, COMMANDS.has(event.toolName));
      return refusal && { block: true, reason: toModel.hidden[refusal] };
    },
    /** The last step before a call runs. */
    restore(event: { toolName: string; input?: unknown }): void {
      if (!PASSED_ON.has(event.toolName)) restoreInput(event.input);
    },
  };
}
