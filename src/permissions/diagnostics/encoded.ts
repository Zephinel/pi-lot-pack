/**
 * Encoded bytes (base64, and its form for web addresses) that look random. The rule of `src/redact` asks for 20 letters and
 * digits in a row, and the signs of these alphabets (`+` and `/`, `-` and `_`) break such a row. Only permission diagnostics
 * ask here: in `src/redact` it would change what Approve for me sends.
 *
 * That a text can be decoded says nothing, as most names and paths can. What tells is how it is written: people write words,
 * and random bytes change between small letters, capitals and digits all the time. Nothing is decoded.
 */
import { random, RUN, URL } from "../../redact/classify.ts";

export interface Range { start: number; end: number }

/** The two alphabets, each with the signs that fill it up. One text never uses both. */
const ALPHABETS = [/[A-Za-z0-9+/]{20,}={0,2}/g, /[A-Za-z0-9_-]{20,}={0,2}/g];
/** As many characters as the other rule asks for: 15 bytes. */
const WINDOW = 20;
/** In so many characters in a row: at least these changes, and at most these characters in words. Measured on random bytes and on names, paths and files of public code. */
const CHANGES = 5;
const IN_WORDS = 13;
/** So many different characters at least: with fewer, no text is as random as the other rule asks for, and `xXxX…` is a pattern. */
const DIFFERENT = 12;
/** A word as in names (`camelCase`, `Title`): shorter ones are common in random text. */
const WORD = /[A-Z][a-z]{2,}|[a-z]{3,}/g;
const DIGIT = 1, CAPITAL = 2, SMALL = 3;
const kindOf = (code: number) => (code >= 48 && code <= 57 ? DIGIT : code >= 65 && code <= 90 ? CAPITAL : code >= 97 && code <= 122 ? SMALL : 0);

/** Whether some part of a text of one alphabet is written as random bytes are. One pass: each character enters the window and leaves it once. */
function mixed(text: string): boolean {
  if (new Set(text).size < DIFFERENT) return false;
  const kinds = Array.from(text, (_, index) => kindOf(text.charCodeAt(index)));
  // From a capital to a small letter a word goes on, and before the last capital of some a new one begins (`HTTPServer`).
  const changes = kinds.map((kind, index) => {
    const before = kinds[index - 1];
    if (!kind || !before) return 0;
    return kind === before ? Number(kind === CAPITAL && kinds[index + 1] === SMALL) : Number(!(before === CAPITAL && kind === SMALL));
  });
  const inWords = new Uint8Array(text.length);
  for (const { index, 0: word } of text.matchAll(WORD)) inWords.fill(1, index, index + word.length);
  let changed = 0, words = 0, capitals = 0, small = 0;
  const count = (index: number, by: 1 | -1) => {
    changed += by * changes[index]!;
    words += by * inWords[index]!;
    if (kinds[index] === CAPITAL) capitals += by;
    if (kinds[index] === SMALL) small += by;
  };
  for (let end = 0; end < text.length; end++) {
    count(end, 1);
    if (end >= WINDOW) count(end - WINDOW, -1);
    // Without both, it is a number in hexadecimal (a commit, a UUID), which the other rule knows.
    if (end >= WINDOW - 1 && capitals > 1 && small > 1 && changed >= CHANGES && words <= IN_WORDS) return true;
  }
  return false;
}
const encodedIn = (text: string): Range[] => ALPHABETS.flatMap((alphabet) => [...text.matchAll(alphabet)])
  .filter(({ 0: found }) => mixed(found)).map(({ index, 0: found }) => ({ start: index, end: index + found.length }));

/** What of a text looks random, by either rule. */
export const randomRanges = (text: string): Range[] => [...[...text.matchAll(RUN)].filter(([run]) => random(run)).map(({ index, 0: run }) => ({ start: index, end: index + run.length })), ...encodedIn(text)];
export const randomIn = (text: string): string[] => randomRanges(text).map(({ start, end }) => text.slice(start, end));
export const looksRandom = (text: string): boolean => randomRanges(text).length > 0;
/** Whether a text has encoded bytes outside of its web addresses, of which only parts are hidden. */
export const looksEncoded = (text: string): boolean => encodedIn(text.replace(URL, " ")).length > 0;

/** An address up to the end of its host and port, which a path, a query or a fragment can come after, or nothing. */
const HOST = /^[^/]*\/\/[^/?#]*/;
/**
 * What looks random in the web addresses of a text, after the host. `src/redact` looks there only where a path comes first.
 * The names of a path are looked at one by one: together they would read as one text of this alphabet. In a query and a
 * fragment a slash can be a part of the value.
 */
export const randomInAddresses = (text: string): Range[] => [...text.matchAll(URL)].flatMap(({ index, 0: address }) => {
  const path = HOST.exec(address)![0].length;
  const query = address.slice(path).search(/[?#]/);
  const from = query < 0 ? address.length : path + query;
  const parts = [...[...address.slice(path, from).matchAll(/[^/]+/g)].map((part) => ({ at: path + part.index, text: part[0] })), ...[...address.slice(from).matchAll(/[^?&#]+/g)].map((part) => ({ at: from + part.index, text: part[0] }))];
  return parts.flatMap((part) => randomRanges(part.text).map(({ start, end }) => ({ start: index + part.at + start, end: index + part.at + end })));
});
