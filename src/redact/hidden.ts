/**
 * Passwords and keys kept from the model that does the work: in the conversation a value stands as a word, and a tool
 * receives the value again. The table is in this process's memory only, shared with a child session in the same
 * process through `globalThis`, as the sandbox's coordinator is; no value is ever written to a file by this module.
 */
import { createHmac, randomBytes } from "node:crypto";

import { FORM_KEYS, FORMS, secretKind } from "./index.ts";

const PREFIX = "pi_hidden_";
/**
 * A legal word in a shell, in a URL and in JSON: nothing around it needs quoting, and no file holds it by chance. Found
 * wherever it stands, as `hideText` puts it wherever the value stood: beside a letter or `_` too.
 */
const WORD = new RegExp(`${PREFIX}[0-9a-f]{16}`, "g");
/** A value that means the same inside and outside any quotes of a shell. */
const SHELL_SAFE = /^[A-Za-z0-9_./:=@%+,-]+$/;
/** Too short to tell apart from ordinary text when it is compared as a whole. */
const SHORTEST = 8;
/**
 * A switch is no secret though its name may say so. Where something is, such as `GIT_ASKPASS`, is asked of the disk
 * (`isPlace`), not told by its first character: a password can start with a dot.
 */
const PLAIN = /^(?:true|false|yes|no|on|off)$/i;

interface Table { key: Buffer; values: Map<string, string>; words: Map<string, string>; exact: string[] }
const KEY = Symbol.for("pi-lot-pack.hidden-values.v1");
function table(): Table {
  const root = globalThis as unknown as Record<symbol, Table | undefined>;
  return (root[KEY] ??= { key: randomBytes(32), values: new Map(), words: new Map(), exact: [] });
}

function wordFor(value: string): string {
  const now = table();
  let word = now.words.get(value);
  if (word === undefined) {
    word = PREFIX + createHmac("sha256", now.key).update(value).digest("hex").slice(0, 16);
    now.words.set(value, word);
    now.values.set(word, value);
  }
  return word;
}

/**
 * The variables whose values are compared as a whole. Those that only look random are a tool's own state (`secretKind`).
 * `isPlace` leaves out a value that is where something is: the gate judges the word, so a word for a file would pass what
 * the file itself would not (hard gate 1), and a word in every path the model reads back would make paths useless. It
 * asks the disk, because a secret can look like a path: an AWS key often holds a slash, a password a dot.
 */
export function learnEnvironment(env: Readonly<Record<string, string | undefined>>, isPlace: (value: string) => boolean = () => false): void {
  const now = table();
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || value.length < SHORTEST || PLAIN.test(value) || now.exact.includes(value)) continue;
    const kind = secretKind(name, value, true);
    if (kind === undefined || kind === "random") continue;
    // A web address is no file, and the sandbox's list of sites holds whatever the gate saw.
    if (kind !== "url" && isPlace(value)) continue;
    now.exact.push(value);
  }
  now.exact.sort((a, b) => b.length - a.length);
}

/** A text with the keys in their own forms and the learned values replaced by their words. */
export function hideText(text: string): string {
  let out = text;
  for (const value of table().exact) if (out.includes(value)) out = out.split(value).join(wordFor(value));
  for (const form of FORM_KEYS) out = out.replace(FORMS[form], (value) => wordFor(value));
  return out;
}

/** A provider's signatures must stay as they are. */
const SIGNED = new Set(["signature", "thinkingSignature", "textSignature", "thoughtSignature"]);
/** Every string in a value hidden, an image's bytes apart. The same object comes back when nothing changed, so a caller can tell. */
export function hideValue<T>(value: T, depth = 0): T {
  if (typeof value === "string") return hideText(value) as T;
  if (typeof value !== "object" || value === null || depth > 32) return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => hideValue(item, depth + 1));
    return items.some((item, index) => item !== value[index]) ? items as T : value;
  }
  const image = (value as { type?: unknown }).type === "image";
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SIGNED.has(key) || (image && key === "data") ? item : hideValue(item, depth + 1);
    if (out[key] !== item) changed = true;
  }
  return changed ? out as T : value;
}

/** A message going to a model again: what the assistant wrote and called is hidden, what it thought stays, as its signature covers it. */
export function hideMessage<T>(message: T): T {
  const { role, content } = message as { role?: unknown; content?: unknown };
  if (role !== "assistant") return hideValue(message);
  if (!Array.isArray(content)) return message;
  const blocks = content.map((block: { type?: unknown }) => block?.type === "thinking" ? block : hideValue(block));
  return blocks.some((block, index) => block !== content[index]) ? { ...message, content: blocks } : message;
}

const visit = (value: unknown, seen: (text: string) => void, depth = 0): void => {
  if (typeof value === "string") seen(value);
  else if (typeof value === "object" && value !== null && depth <= 32) for (const item of Object.values(value)) visit(item, seen, depth + 1);
};
const wordsIn = (text: string) => text.match(WORD) ?? [];

export type Refusal = "gone" | "unsafe";
/**
 * Why a call cannot use the words in its input, asked before anyone is asked about the call: a word this process did
 * not hand out (`gone`, Pi was restarted), which would otherwise be written into a file as it stands; or, for a command,
 * a value with characters a shell reads (`unsafe`), which would change what runs.
 */
export function refusalFor(input: unknown, command: boolean): Refusal | undefined {
  const { values } = table();
  let refusal: Refusal | undefined;
  visit(input, (text) => {
    for (const word of wordsIn(text)) {
      const value = values.get(word);
      if (value === undefined) refusal = "gone";
      else if (command && !SHELL_SAFE.test(value)) refusal ??= "unsafe";
    }
  });
  return refusal;
}

/** A call's input with each word back as its value, in place, as Pi's `tool_call` asks. What holds no word is not touched. */
export function restoreInput(input: unknown): void {
  const { values } = table();
  const restore = (value: unknown, depth = 0): unknown => {
    if (typeof value === "string") return value.replace(WORD, (word) => values.get(word) ?? word);
    if (typeof value !== "object" || value === null || depth > 32) return value;
    for (const key of Object.keys(value)) {
      const before = (value as Record<string, unknown>)[key];
      const after = restore(before, depth + 1);
      if (after !== before) (value as Record<string, unknown>)[key] = after;
    }
    return value;
  };
  restore(input);
}
