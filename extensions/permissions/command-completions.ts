/** Argument completions for `/permissions`, kept light so extension load does not pull in `commands.ts`. */
import { LEVELS, text } from "./copy.ts";

export interface Completion { value: string; label: string; description?: string }

export function completions(prefix: string): Completion[] | null {
  const [command, ...rest] = prefix.split(/\s+/);
  // What is already typed stays; only the last word is completed.
  const typed = rest.slice(0, -1);
  // A word typed in full offers nothing: with a list open, Pi's editor takes Enter to fill in the choice, not to run the command.
  const values = (list: readonly string[], help: (value: string) => string | undefined = (value) => text.argumentHelp[value]) => list.includes(rest.at(-1) ?? "") ? null : list.filter((value) => !typed.includes(value) && value.startsWith(rest.at(-1) ?? ""))
    .map((value) => { const description = help(value); return { value: [command, ...typed, value].join(" "), label: value, ...(description ? { description } : {}) }; });
  if (rest.length === 0) return text.commands.filter((item) => item.label.startsWith(command ?? ""));
  if (command === "level") return values(typed.some((word) => (LEVELS as readonly string[]).includes(word)) ? ["--session", ...(typed.includes("pass") ? ["--yes"] : [])] : [...LEVELS, "--session"]);
  if (command === "delegate") return values(["off"], () => text.argumentHelp.delegateOff);
  if (command === "diagnostics") return typed.length ? null : values(Object.keys(text.diagnostics.words), (word) => text.diagnostics.words[word]);
  if (command === "pass-sandbox") return values(typed.some((word) => word === "on" || word === "off") ? ["--session"] : ["on", "off", "--session"]);
  return null;
}
