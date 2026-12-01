/**
 * What the approve-for-me delegate sends to the classifier model about one question, and nothing
 * more: the user's latest message, the call, its paths as placeholders and the reason it is asked about. Never a file's
 * content, never the rest of the conversation, never the user's rules. The home and project directories, the user's and
 * the machine's name are replaced (`places.ts`); secrets are hidden by the
 * module of its own that does only that (`src/redact`). What is sent is fixed: `SENT` lists it, the agreement question shows
 * it item by item, and the agreement keeps its fingerprint, `SENDS`, so a change of the list asks the user again.
 */
import { createHash } from "node:crypto";
import type { Facts } from "../evaluate/types.ts";
import { clean, type Places } from "../places.ts";
import { redactCommand, redactInput, redactMessage, redactOutgoing, redactText, RULES } from "../../redact/index.ts";

/** One question, as the gate has it. */
export interface DelegateCall {
  tool: string;
  reason: string;
  level: string;
  cwd: string;
  facts: Facts;
  /** For the shell: the whole command line. */
  command?: string;
  /** For any other tool: its arguments. */
  input?: unknown;
  /** For a tool from an extension: where it comes from and how it describes itself. */
  source?: string;
  description?: string;
}

/**
 * The file tools: what they read or write is a file's content. Of them only the facts are sent, the
 * paths and what is done to them; never an input. By name, whoever registered it:
 * an extension that took one of these names (pi-cc-extensions takes `write`) writes files all the
 * same. Judging it is another matter, where it stays a tool of an extension.
 */
export const PI_FILE_TOOLS: ReadonlySet<string> = new Set(["read", "write", "edit", "ls", "grep", "find"]);

/**
 * Everything that may be sent, item by item, with its limits. The agreement question has one line for each, from
 * `delegate-copy.ts`; `stateFor()` writes nothing else (a test walks what it writes).
 */
export const SENT = {
  /** The user's latest message. */
  message: { characters: 1000 },
  /** For the shell: the whole command, in one rendering, so that one masking covers what is sent. */
  command: { characters: 2000 },
  /** For a tool from an extension: where it comes from, its description and its inputs, cut. */
  extension: { value: 200, description: 300, depth: 3, items: 30 },
  /** The paths the step uses and the working folder, as placeholders; for Pi's file tools nothing else. */
  paths: { path: 200, items: 30 },
  /** The tool's name, whether it uses the network, why it is asked about and how strict the settings are. */
  call: {},
} as const;
export type SentItem = keyof typeof SENT;

/** Where in what is sent each item lies: the first key, or the first two under `tool_call`. */
const ITEM_OF: Readonly<Record<string, SentItem>> = {
  user_request: "message", why_asked: "call", protection_level: "call",
  "tool_call.tool": "call", "tool_call.network": "call",
  "tool_call.command": "command",
  "tool_call.extension": "extension", "tool_call.tool_description": "extension", "tool_call.arguments": "extension",
  "tool_call.paths": "paths", "tool_call.working_directory": "paths",
};
/** The item a key path of what is sent belongs to; `undefined` for a path that is none. */
export const itemOf = (path: string): SentItem | undefined => ITEM_OF[path.split(".").slice(0, 2).join(".")] ?? ITEM_OF[path.split(".")[0]!];
/** Every key path of what is sent down to its values, list positions left out. */
export function sentPaths(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => sentPaths(item, at));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => sentPaths(item, at ? `${at}.${key}` : key));
  return at ? [at] : [];
}

/** Every text of what is sent, its keys too, with keys in their forms hidden: the last step, so no item can be missed. */
function outbound(value: unknown): unknown {
  if (typeof value === "string") return redactOutgoing(value);
  if (Array.isArray(value)) return value.map(outbound);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [redactOutgoing(key), outbound(item)]));
  return value;
}

const AREA: Record<string, string> = { trusted: "trusted", readonly: "read-only", outside: "outside" };

/** Arguments with every text cleaned and cut; what lies deeper than a few levels is left out. Secrets were hidden before (`redactInput`). */
function argumentsOf(value: unknown, send: (text: string, limit: number) => string, depth = 0): unknown {
  const { value: limit, depth: deepest, items } = SENT.extension;
  if (typeof value === "string") return send(value, limit);
  if (typeof value !== "object" || value === null) return typeof value === "number" || typeof value === "boolean" || value === null ? value : undefined;
  if (depth >= deepest) return "<more>";
  if (Array.isArray(value)) return value.slice(0, items).map((item) => argumentsOf(item, send, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, items).map(([key, item]) => [send(key, limit), argumentsOf(item, send, depth + 1)]));
}

export function stateFor(call: DelegateCall, message: string | undefined, places: Places): Record<string, unknown> {
  const { facts } = call;
  // Hidden before it is cut, so that a cut cannot leave half a key that no longer looks like one. A text that may hold
  // a command is read as one (the command, the user's message, a tool's inputs), the user's message as prose too; any
  // other only for keys.
  const send = (text: string, limit: number) => clean(redactText(text), places, limit);
  const sendCommand = (text: string, limit: number) => clean(redactCommand(text), places, limit);
  const tool: Record<string, unknown> = { tool: call.tool };
  if (call.source) tool.extension = send(call.source, SENT.extension.value);
  if (call.description) tool.tool_description = send(call.description, SENT.extension.description);
  tool.working_directory = send(call.cwd, SENT.paths.path);
  if (call.command !== undefined) tool.command = sendCommand(call.command, SENT.command.characters);
  else if (call.input !== undefined && !PI_FILE_TOOLS.has(call.tool)) tool.arguments = argumentsOf(redactInput(call.input), (text, limit) => clean(redactOutgoing(text), places, limit));
  tool.paths = facts.paths.slice(0, SENT.paths.items).map((path) => ({ path: send(path.resolved, SENT.paths.path), access: path.access, area: AREA[path.zone] ?? path.zone, ...(path.guessed ? { guessed: true } : {}) }));
  tool.network = facts.network;
  return outbound({
    ...(message?.trim() ? { user_request: clean(redactMessage(message.trim()), places, SENT.message.characters) } : {}),
    tool_call: tool, why_asked: call.reason, protection_level: call.level,
  }) as Record<string, unknown>;
}

/**
 * Raised when a change to how this file builds what is sent sends more or hides less: the agreement's fingerprint
 * changes with it, so every user agrees once more. A test pins this file's code and says so when it changes.
 */
export const REVISION = 3;
/**
 * The fingerprint of what is sent, kept in the agreement: the items, where they lie, their limits, the rules that
 * hide secrets (`RULES` of `src/redact`) and `REVISION`, not the words that show them. Only data and the rules' text go in, never the text of
 * functions, which differs with the loader (Pi's jiti and Node give two texts for the same code).
 */
export const SENDS = createHash("sha256").update(JSON.stringify({ REVISION, SENT, ITEM_OF, RULES})).digest("hex").slice(0, 12);
