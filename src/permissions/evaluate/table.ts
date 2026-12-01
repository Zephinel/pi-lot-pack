/**
 * A lookup table keyed by words from outside: a command's words, a tool's name, a user's file. Only its own keys
 * answer; a word every object has as a property (`toString`, `constructor`, `__proto__`) finds nothing, as any other
 * unknown word (such words made judging throw, or run out of memory and take Pi down).
 */
export function table<T>(entries: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, T>, entries));
}
