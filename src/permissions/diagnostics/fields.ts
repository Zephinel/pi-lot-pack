/**
 * What the fields hold that this extension itself puts into the records of permission diagnostics. In any other value a long
 * random run is taken for a key, and the whole value is hidden. In these it is known what the value is: a command is looked
 * at word by word, and a folder's or a commit's name is no key.
 *
 * A field is known by its whole place in a kind of record, never by its name: `scripts` or `command` in what a tool was
 * given can be anything. Both what makes a record and what exports it ask here. A field that is not here is looked at like
 * any value, so one that is forgotten hides too much, never too little.
 */
import { ID } from "./command-words.ts";
import { looksRandom } from "./encoded.ts";

/** `words`: a list of a command's first words. `end`: the end of a command whose middle is left out. `source`: where a tool comes from, as Pi says it. */
export type Holds = "command" | "words" | "end" | "path" | "source";

/** A rule, wherever records have one. */
const rule = (at: string): Record<string, Holds> => ({ [`${at}/exact`]: "command", [`${at}/prefix`]: "words", [`${at}/scripts`]: "path", [`${at}/source`]: "source" });
const OFFERS: Record<string, Holds> = { "judged/offers/*/text": "command", "judged/offers/*/prefix": "words" };
const FIELDS = new Map(Object.entries({
  rules: { ...rule("rules/commands/*"), ...rule("entries/*/rule"), "tools/*/source": "source" },
  tool: { "from/source": "source" },
  request: { ...OFFERS, "tool_call/command": "command", "tool_call/command/text": "command", "tool_call/command/end": "end" }, rejudged: OFFERS,
  delegate: { "input/tool_call/command": "command", "input/tool_call/working_directory": "path", "input/tool_call/extension": "source" },
  decision: rule("saved/*/rule"),
  grant: { ...rule("added/*/rule"), ...rule("removed/*/rule") },
} satisfies Record<string, Record<string, Holds>>).map(([of, fields]) => [of, new Map<string, Holds>(Object.entries(fields))]));

/** What a field holds. `of`: the kind of the record, or what a context is; `place`: the names that lead to the field. */
export const holds = (of: string, place: readonly string[]): Holds | undefined =>
  (place.length > 5 ? undefined : FIELDS.get(of)?.get(place.map((name) => (/^\d+$/.test(name) ? "*" : name)).join("/")));

const PATH = /^(?:\/|<(?:project|home)>)/;
const LOCAL = /^(?:\.{0,2}|~)\//;
/** A package from Git, held at one commit. */
const PINNED = new RegExp(`^(git:\\S+)@${ID}$`);
/** Whether a value is what its field holds, in a form in which nothing random is a key. */
export const isPlace = (held: Holds | undefined, value: unknown): boolean => {
  if (typeof value !== "string") return false;
  if (held === "path") return PATH.test(value);
  if (held !== "source") return false;
  const pinned = PINNED.exec(value);
  return pinned ? !looksRandom(pinned[1]!) : LOCAL.test(value);
};
