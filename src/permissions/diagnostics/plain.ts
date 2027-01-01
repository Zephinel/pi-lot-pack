/**
 * How the diagnostics read a message and its entry in the session: only through this file. Others can have changed them, so
 * that to read a field runs their code: a function that gives the value, or an object that answers for another one. Nothing
 * here runs any. It has a file of its own because a message can come before the rest of the diagnostics is loaded.
 *
 * Two questions, and the second asks for more. What a field is (`look`): its words can be kept where nobody's code gives
 * them. And whether the thing is only what is seen of it (`isPlain`, `isWhole`): a session is saved as JSON, and there an
 * object can say by itself how it is written (`toJSON`), so that what is saved is not what was seen. Who sent a message is
 * known only of plain ones. Asked of the message itself, when it comes and each time it is looked at: a copy no longer shows it.
 */
import { isProxy } from "node:util/types";

/** What a field is that only the code of somebody else could tell. */
export const UNTOLD = Symbol("untold");
/** The value that a field has when it is read, found where reading would find it. */
export function look(one: unknown, name: string | number): unknown {
  if (typeof one !== "object" || one === null) return undefined;
  for (let at: object | null = one; at !== null; at = Object.getPrototypeOf(at) as object | null) {
    // Asked first of each: every other question to a proxy would run its code.
    if (isProxy(at)) return UNTOLD;
    const field = Object.getOwnPropertyDescriptor(at, name);
    if (field) return "value" in field ? field.value : UNTOLD;
  }
  return undefined;
}
/** Whether a field is this word. Undefined: only somebody's code could tell, also of an object, which can be saved as any word. That is neither yes nor no. */
export function says(one: unknown, name: string, word: string): boolean | undefined {
  const field = one === UNTOLD ? UNTOLD : look(one, name);
  return field === word ? true : field === undefined || typeof field === "string" ? false : undefined;
}
/** The words of a message's content; undefined where they cannot all be told: a part that says it is text and has none is not left out without a word. */
export function wordsIn(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (isProxy(content) || !Array.isArray(content)) return undefined;
  const words: string[] = [];
  for (let index = 0; index < content.length; index++) {
    const part = look(content, index);
    const type = look(part, "type");
    if (typeof type !== "string") return undefined;
    if (type !== "text") continue;
    const text = look(part, "text");
    if (typeof text !== "string") return undefined;
    words.push(text);
  }
  return words.join("\n");
}
/**
 * The entries from the session's first one to its last, as the model has them now. Pi's own list of them (`getBranch`) reads
 * each entry's parent, which can run somebody's code; where the session ends and what a name stands for, Pi says without
 * reading an entry. `whole`: the way back came to the first entry, which says that nothing is before it. It can be lost
 * before that, where a parent cannot be told, is not there or was met already: then others can be missing, and none is guessed.
 */
export function branchOf(session: { getLeafId?(): string | null; getEntry?(id: string): unknown } | undefined): { entries: readonly unknown[]; whole: boolean } {
  const entries: unknown[] = [];
  const met = new Set<string>();
  let next: unknown = session?.getLeafId?.();
  while (typeof next === "string" && !met.has(next)) {
    met.add(next);
    const entry = session?.getEntry?.(next);
    if (entry === undefined) break;
    entries.push(entry);
    next = look(entry, "parentId");
  }
  return { entries: entries.reverse(), whole: next === null };
}

/** Fields with a value of their own, in an object of no other kind. */
function isPart(one: unknown): one is Readonly<Record<string, unknown>> {
  // A proxy is asked first: every other question would run its code.
  if (typeof one !== "object" || one === null || isProxy(one) || Array.isArray(one)) return false;
  const kind: unknown = Object.getPrototypeOf(one);
  if ((kind !== Object.prototype && kind !== null) || "toJSON" in one) return false;
  // What is not in this loop is neither read nor written down.
  for (const key in one) if (!("value" in (Object.getOwnPropertyDescriptor(one, key) ?? {}))) return false;
  return true;
}

/** Such an object that has these fields and is saved with them: they can be read as they are. */
export function isWhole<Name extends string>(one: unknown, names: readonly Name[]): one is Readonly<Record<Name, unknown>> {
  return isPart(one) && names.every((name) => Object.prototype.propertyIsEnumerable.call(one, name));
}
/** A list of such parts with nothing else to it. */
export function isPlain(content: unknown): content is readonly Readonly<Record<string, unknown>>[] {
  if (isProxy(content) || !Array.isArray(content) || Object.getPrototypeOf(content) !== Array.prototype || "toJSON" in content) return false;
  // Its places and its length: what is more than these is none, and an empty place is no part.
  if (Reflect.ownKeys(content).length !== content.length + 1) return false;
  for (let index = 0; index < content.length; index++) if (!isPart(Object.getOwnPropertyDescriptor(content, index)?.value)) return false;
  return true;
}
