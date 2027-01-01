// A session as Pi's session manager gives it, over a list that a test changes as it likes: each entry stays under the name
// that it had when it came, whatever becomes of it since, and one put in its place gets its own name where that can be read.
import { isProxy } from "node:util/types";

const nameOf = (entry) => {
  const id = typeof entry === "object" && entry !== null && !isProxy(entry) ? Object.getOwnPropertyDescriptor(entry, "id")?.value : undefined;
  return typeof id === "string" && id ? id : undefined;
};

export function sessionOf(branch) {
  let [entries, names, named] = [[], [], new Map()];
  /** What became of the list since it was looked at. It runs no code of an entry. */
  const keep = () => {
    names = branch.map((entry, at) => (entry === entries[at] ? names[at] : nameOf(entry) ?? names[at] ?? `#${at}`));
    entries = [...branch];
    named = new Map(names.map((name, at) => [name, entries[at]]));
  };
  return {
    keep,
    getLeafId() { keep(); return names.at(-1) ?? null; },
    getEntry: (name) => named.get(name),
    getBranch() { keep(); return branch; },
  };
}
