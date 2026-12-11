/**
 * Whether the rows above the input box stand right at it. Pi draws what extensions put there in the
 * order each was last set, so another extension's lines, set later or set again, come between these rows and the input
 * box, and Pi has no way to ask for a place. This finds the list Pi keeps those components in, by looking through Pi's
 * component tree. The tree is not a public interface: when the list is not found, nothing is known and nothing is done.
 */
import type { Component } from "@earendil-works/pi-tui";

/** A list longer than this is not looked into: the conversation, never the few rows above the input box. */
const LONGEST = 64;
const DEEPEST = 8;
/** The most objects looked at in one search. */
const MOST = 2000;

/**
 * Where the list that holds `component` is kept among what `root` draws: read anew each time, because Pi makes a new
 * list whenever any extension sets its lines.
 */
export type Place = () => unknown;

export function placeOf(root: unknown, component: Component): Place | undefined {
  const seen = new Set<object>();
  const visit = (node: unknown, depth: number): Place | undefined => {
    if (typeof node !== "object" || node === null || depth > DEEPEST || seen.size >= MOST || seen.has(node) || ArrayBuffer.isView(node)) return undefined;
    if (Array.isArray(node) && node.length > LONGEST) return undefined;
    seen.add(node);
    // A part that cannot be read (a property that throws) is passed over: the tree is Pi's, and reading it stops no frame.
    let entries: [string, unknown][];
    try {
      entries = Object.entries(node);
      // Pi 1.7 gives extensions its terminal view behind a Proxy that lists no keys of its own: its children are read by
      // name.
      if (!entries.some(([key]) => key === "children") && "children" in node) entries.push(["children", (node as { children?: unknown }).children]);
    } catch { return undefined; }
    for (const [key, value] of entries) {
      if (Array.isArray(value) && value.includes(component)) return () => (node as Record<string, unknown>)[key];
      const found = visit(value, depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return visit(root, 0);
}

/** True when `component` is the last of its list, false when something comes after it, undefined when it is not there. */
export function isNearest(place: Place | undefined, component: Component): boolean | undefined {
  let list: unknown;
  try { list = place?.(); } catch { return undefined; }
  return Array.isArray(list) && list.includes(component) ? list.at(-1) === component : undefined;
}
