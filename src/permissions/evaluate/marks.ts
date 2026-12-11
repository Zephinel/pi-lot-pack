/**
 * Word-kind marks carried through command analysis, kept free of `unbash` so callers such as `programs.ts` and
 * startup copy helpers can strip marks without loading the shell parser.
 */

/**
 * `glob`: the word has an unquoted, unescaped `*`, `?` or `[`, so the shell expands it.
 * `unfollowed`: the text here is not what the shell will see, so the word names no path.
 */
export type WordKind = "plain" | "glob" | "unfollowed";

/**
 * A word carries its kind through command analysis as one trailing private-use character, so that a
 * path taken from it (the word itself, an option's attached value, the path of `rev:path`) is known
 * to come from that word and from no other word with the same text.
 *
 * These characters are legal in file names. A plain word that itself ends in one gets the plain
 * mark, so the last such character of a marked word is always ours and everything before it is the
 * command's. Decode a text once: a second `unmark` would take a literal character for a mark.
 */
export const MARKS: Record<string, WordKind> = { "\uE000": "glob", "\uE001": "unfollowed", "\uE002": "plain", "\uE003": "plain" };
export const MARK_OF: Record<WordKind, string> = { plain: "\uE002", glob: "\uE000", unfollowed: "\uE001" };
/** The mark of a plain word whose leading `~` was quoted or escaped (`SimpleCommand.tildes`). */
export const TILDE = "\uE003";

/** Splits a marked text, once, into the text and the kind of the word it came from; `tilde`: see `SimpleCommand.tildes`. */
export function unmark(text: string): { text: string; kind: WordKind; tilde: boolean } {
  const mark = text.slice(-1);
  const kind = MARKS[mark];
  return kind ? { text: text.slice(0, -1), kind, tilde: mark === TILDE } : { text, kind: "plain", tilde: false };
}

/** The same word, read as the shell reads an unquoted `~`: the home folder. */
export const homeReading = (text: string): string => (text.endsWith(TILDE) ? text.slice(0, -1) + MARK_OF.plain : text);
