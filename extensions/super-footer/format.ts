/**
 * A module's own format: a template of the module's values and
 * text of the user's. `{staged}` is a value; `[ +{staged}]` is a group, left out when every value in it is empty; `\`
 * before `{ } [ ] \` writes the character itself. The template is read when the settings are, so a wrong one is told
 * then and never breaks a frame; it takes the place of the module's full form, and its shorter forms stay its own.
 */
import type { Part } from "./modules/types.ts";

export type Node =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "value"; readonly name: string }
  | { readonly kind: "group"; readonly nodes: readonly Node[] };

export type Parsed = { readonly ok: true; readonly nodes: readonly Node[] } | { readonly ok: false; readonly problem: Problem };
/** What is wrong with a template, for the words to say. */
export type Problem =
  | { readonly kind: "unknown"; readonly name: string }
  | { readonly kind: "unclosed"; readonly mark: "{" | "[" }
  | { readonly kind: "stray"; readonly mark: "}" | "]" }
  | { readonly kind: "emptyName" }
  | { readonly kind: "noValue" }
  | { readonly kind: "tooLong"; readonly most: number };

/** The longest template: a footer line is shorter, and reading one deeper than this could run out of stack. */
export const FORMAT_MOST = 500;

const SPECIAL = new Set(["{", "}", "[", "]", "\\"]);

/** A template read against the values its module has. */
export function parseFormat(template: string, names: readonly string[]): Parsed {
  if (template.length > FORMAT_MOST) return { ok: false, problem: { kind: "tooLong", most: FORMAT_MOST } };
  const known = new Set(names);
  let at = 0;
  const read = (inGroup: boolean): readonly Node[] | Problem => {
    const nodes: Node[] = [];
    let text = "";
    const flush = () => { if (text) nodes.push({ kind: "text", text }); text = ""; };
    while (at < template.length) {
      const char = template[at]!;
      if (char === "\\" && at + 1 < template.length && SPECIAL.has(template[at + 1]!)) { text += template[at + 1]; at += 2; continue; }
      if (char === "{") {
        const end = template.indexOf("}", at + 1);
        if (end < 0) return { kind: "unclosed", mark: "{" };
        const name = template.slice(at + 1, end).trim();
        if (!name) return { kind: "emptyName" };
        if (!known.has(name)) return { kind: "unknown", name };
        flush();
        nodes.push({ kind: "value", name });
        at = end + 1;
        continue;
      }
      if (char === "}") return { kind: "stray", mark: "}" };
      if (char === "[") {
        at += 1;
        const inner = read(true);
        if (!Array.isArray(inner)) return inner as Problem;
        flush();
        nodes.push({ kind: "group", nodes: inner });
        continue;
      }
      if (char === "]") {
        if (!inGroup) return { kind: "stray", mark: "]" };
        at += 1;
        flush();
        return nodes;
      }
      text += char;
      at += 1;
    }
    if (inGroup) return { kind: "unclosed", mark: "[" };
    flush();
    return nodes;
  };
  const nodes = read(false);
  if (!Array.isArray(nodes)) return { ok: false, problem: nodes as Problem };
  // A template with no value would show the same text whatever happens: a label, not a module.
  const hasValue = (list: readonly Node[]): boolean => list.some((node) => node.kind === "value" || (node.kind === "group" && hasValue(node.nodes)));
  if (!hasValue(nodes)) return { ok: false, problem: { kind: "noValue" } };
  return { ok: true, nodes };
}

/**
 * The template filled in: each value as the module draws it, the user's text in the color of the value it stands
 * next to (the first value of its group, else of the whole template). Undefined when nothing but text would be left,
 * so the module is not drawn: no pill with only the user's words in it.
 */
export function renderFormat(nodes: readonly Node[], values: Readonly<Record<string, readonly Part[] | undefined>>): Part[] | undefined {
  const firstValue = (list: readonly Node[]): Part | undefined => {
    for (const node of list) {
      const found = node.kind === "value" ? values[node.name]?.[0] : node.kind === "group" ? firstValue(node.nodes) : undefined;
      if (found) return found;
    }
    return undefined;
  };
  let shown = false;
  const fill = (list: readonly Node[], anchor: Part | undefined): Part[] => list.flatMap((node): Part[] => {
    if (node.kind === "value") {
      const value = values[node.name];
      if (!value?.length) return [];
      shown = true;
      return [...value];
    }
    if (node.kind === "group") {
      const inner = firstValue(node.nodes);
      // A group with no value of its own present is left out, as an empty one is.
      return inner ? fill(node.nodes, inner) : [];
    }
    const like: Pick<Part, "tone" | "effect"> = anchor ?? { tone: "text" };
    return [{ text: node.text, tone: like.tone, ...(like.effect ? { effect: like.effect } : {}) }];
  });
  const parts = fill(nodes, firstValue(nodes));
  return shown ? parts : undefined;
}
