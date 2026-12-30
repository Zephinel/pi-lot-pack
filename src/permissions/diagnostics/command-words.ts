/**
 * Which parts of a command look as random as a key and are not known to be something else. Known are, from the command
 * alone: the full id of a Git object where git takes one, the program where it is named by its path, and the script that a
 * shell or an interpreter is given. The same characters anywhere else (`make 55c6…`, `git log -S 55c6…`) say nothing of what
 * they are and count as random. Nothing is looked up: no repository is read, and nothing is run.
 */
import { forEachChild, parse, type Script, type SyntaxNode } from "unbash";

import { secretKind, URL } from "../../redact/classify.ts";
import { gitOptions } from "../evaluate/commands.ts";
import { scriptAtStart, SHELLS } from "../evaluate/script-names.ts";
import { looksRandom, randomRanges, type Range } from "./encoded.ts";

/** The full id of a Git object: a short one is never long enough to look random. */
export const ID = "[0-9a-f]{40}(?:[0-9a-f]{24})?";
/**
 * Which of a subcommand's words, without its options, are commits or other objects. `revisions`: from the first on, as long
 * as those before are revisions too, as after the first path all are paths. `beside`: the first, if a path comes after it.
 * `later`: all but the first; `sources`: of those the ones that also say where to (`<id>:refs/heads/x`).
 */
type At = "every" | "first" | "beside" | "second" | "later" | "sources" | "revisions" | "none";
/**
 * `alone`: options that take no value. `value`: options whose value, the next word, is no object. `object`: whose value is
 * one. `lists`: options that turn the other words into names to look for; so does each of `object` where they do.
 */
interface Takes { at: At; alone?: string; value?: string; object?: string; lists?: string; objectsList?: true }
const DIFF: Takes = {
  at: "revisions", value: "-S -G -O -U -l --diff-filter --unified",
  alone: "-p -s -w -b -z -r -t -a -R -M -C -W -c --cc --patch --no-patch --raw --stat --numstat --shortstat --summary --name-only --name-status --check --color --no-color --word-diff --color-words --minimal --patience --histogram --no-renames --find-renames --find-copies --no-ext-diff --no-prefix --cached --staged --merge-base --quiet --exit-code --text --binary --full-index --abbrev --function-context --ignore-all-space --ignore-space-change --ignore-blank-lines",
};
const LOG: Takes = {
  at: "revisions", value: `${DIFF.value} -n -L --max-count --skip --grep --author --committer --since --until --after --before --date --format`,
  alone: `${DIFF.alone} -m -i -E -F -P -g --oneline --graph --all --branches --tags --remotes --reverse --first-parent --merges --no-merges --follow --decorate --no-decorate --left-right --cherry-mark --cherry-pick --left-only --right-only --boundary --date-order --topo-order --author-date-order --abbrev-commit --no-abbrev-commit --pretty --show-signature --no-walk --count --objects --parents --children --full-history --all-match --invert-grep --no-notes`,
};
const PICK = "-n -x -e -s --edit --no-edit --no-commit --signoff --ff --allow-empty --keep-redundant-commits";
/** By the subcommand, or by it and the word after it where that decides what the others are. One that is not here takes none that is known. */
const TAKES = new Map<string, Takes>(Object.entries({
  log: LOG, show: LOG, "rev-list": LOG, whatchanged: LOG, diff: DIFF, "diff-tree": { ...DIFF, alone: `${DIFF.alone} -m --root --no-commit-id` },
  difftool: { at: "revisions", alone: "-y -d -g --no-prompt --dir-diff --gui --cached --staged", value: "-t -x --tool --extcmd" },
  shortlog: { at: "revisions", alone: "-s -n -e -sn -ns -sne --summary --numbered --email --no-merges --all", value: "--since --until --author" },
  "format-patch": { at: "revisions", alone: "-n -N -k -s --stdout --cover-letter --signoff --root", value: "-o --output-directory" },
  "bisect start": { at: "revisions", alone: "--no-checkout --first-parent", value: "--term-old --term-new --term-good --term-bad" },
  "bisect good": { at: "every" }, "bisect old": { at: "every" }, "bisect bad": { at: "first" }, "bisect new": { at: "first" }, "bisect skip": { at: "every" }, "bisect reset": { at: "first" },
  "cherry-pick": { at: "every", alone: PICK, value: "-m -X --mainline --strategy --strategy-option" }, revert: { at: "every", alone: PICK, value: "-m -X --mainline --strategy --strategy-option" },
  merge: { at: "every", alone: "-q -n -e --quiet --edit --no-edit --ff --no-ff --ff-only --squash --commit --no-commit --stat --no-stat --signoff --no-verify --allow-unrelated-histories --autostash", value: "-m -F -s -X --message --file --strategy --strategy-option" },
  "merge-base": { at: "every", alone: "-a --all --octopus --independent --is-ancestor" },
  rebase: {
    at: "every", object: "--onto", value: "-s -X -x --strategy --strategy-option --exec",
    alone: "-i -q -v -f -r --interactive --autosquash --no-autosquash --autostash --no-autostash --keep-base --keep-empty --force-rebase --rebase-merges --root --no-verify --update-refs",
  },
  "rev-parse": { at: "every", alone: "-q --verify --short --quiet --symbolic --symbolic-full-name --abbrev-ref --revs-only --no-flags" },
  "range-diff": { at: "every" }, cherry: { at: "every", alone: "-v" }, "show-branch": { at: "every" }, "read-tree": { at: "every", alone: "-m -u -i --reset" }, "verify-commit": { at: "every", alone: "-v --raw" },
  "name-rev": { at: "every", alone: "--tags --name-only --always", value: "--refs --exclude" },
  describe: { at: "every", alone: "--all --tags --contains --long --always --exact-match --first-parent", value: "--match --exclude" },
  "cat-file -p": { at: "first" }, "cat-file -t": { at: "first" }, "cat-file -s": { at: "first" }, "cat-file -e": { at: "first" },
  "cat-file commit": { at: "first" }, "cat-file tree": { at: "first" }, "cat-file blob": { at: "first" }, "cat-file tag": { at: "first" },
  "ls-tree": { at: "first", alone: "-r -t -d -l -z --name-only --long --full-tree --full-name" }, archive: { at: "first", alone: "-v --verbose", value: "-o --output --format --prefix" },
  blame: { at: "beside", alone: "-w -s -l -e -f -n -M -C --root --show-stats", value: "-L" },
  reset: { at: "first", alone: "-q -p --quiet --patch --hard --soft --mixed --keep --merge" },
  checkout: { at: "first", alone: "-f -q -p --force --quiet --patch --detach --no-track", value: "-b -B" },
  "switch --detach": { at: "first" }, "switch -d": { at: "first" }, "switch -c": { at: "second" }, "switch -C": { at: "second" },
  restore: { at: "none", alone: "-q -p -S -W --quiet --patch --staged --worktree", object: "--source" },
  commit: {
    at: "none", alone: "-a -q -s -v -n --all --quiet --amend --edit --no-edit --no-verify --signoff --allow-empty --allow-empty-message", value: "-m -F --message --file --author --date",
    object: "--fixup --squash --reuse-message --reedit-message",
  },
  tag: { at: "second", alone: "-a -s -f --annotate --sign --force", value: "-m -F -u --message --file --local-user", lists: "-l -n --list --sort --format --column", object: "--contains --no-contains --merged --no-merged --points-at", objectsList: true },
  branch: {
    at: "second", alone: "-f -q --force --quiet --track --no-track", lists: "-a -r -v -vv -l --all --remotes --verbose --list --sort --format --column --show-current", object: "--contains --no-contains --merged --no-merged --points-at", objectsList: true,
  },
  "worktree add": { at: "second", alone: "-f -d -q --force --detach --quiet --checkout --no-checkout --lock --track --no-track --guess-remote", value: "-b -B --reason" },
  fetch: { at: "later", alone: "-q -v -f -p -t --quiet --verbose --force --prune --tags --no-tags --dry-run --unshallow", value: "--depth --deepen" },
  push: { at: "sources", alone: "-q -v -f -u -n --quiet --verbose --force --force-with-lease --set-upstream --dry-run --atomic --no-verify --tags --follow-tags", value: "-o --push-option" },
} satisfies Record<string, Takes>));
const optionsOf = new Map([...TAKES.values()].map((takes) => [takes, new Map((["alone", "value", "object", "lists"] as const).flatMap((is) => (takes[is] ?? "").split(" ").filter(Boolean).map((option) => [option, is] as const)))]));
/** A revision that cannot be taken for a path: `HEAD~2`, `55c60d2^`, `<id>..HEAD`. A branch's name can be one of a file. */
const ONE = "\\^?(?:@|(?:[A-Z]+_)?HEAD|[0-9a-f]{7,64})(?:[~^][0-9~^]*)?";
const REVISION = new RegExp(`^(?:${ONE}|(?:${ONE})?\\.{2,3}(?:${ONE})?|${ONE}:.*)$`);
/** The ids in such a word: `<id>`, `^<id>`, `<id>~2`, `<id>^{commit}`, `<id>..<id>`, `<id>:src/a.ts`. */
const IDS = new RegExp(`(?<=^\\^?|(?:^|[^/])\\.{2,3})${ID}(?=$|[~^]|\\.\\.)`, "g");

const programOf = (words: readonly string[]) => words[0]?.split("/").at(-1);

/**
 * Which words of a command are objects of Git: those in a place where the subcommand takes nothing else. An option that is
 * not listed can change what any word is, before it or after it (`git tag v1 … --list`, `git diff … --no-index`), so with one
 * nothing is known; the same with a word that a shell makes. What is missing in the lists only hides more.
 */
function objectsOf(words: readonly string[]): number[] {
  if (programOf(words) !== "git") return [];
  // Of options that are not followed (`-c`, `--git-dir`) no word is kept, so nothing after them is known.
  const [, sub, ...rest] = gitOptions(words)?.keep ?? words.map((_, index) => index);
  if (sub === undefined) return [];
  const both = rest.length ? TAKES.get(`${words[sub]} ${words[rest[0]!]}`) : undefined;
  const takes = both ?? TAKES.get(words[sub]!);
  if (!takes) return [];
  const options = optionsOf.get(takes)!;
  const objects: number[] = [], others: number[] = [];
  let lists = false, ended = false;
  for (let index = both ? 1 : 0; index < rest.length; index++) {
    const word = words[rest[index]!]!;
    if (word === "--") { ended = true; break; }
    if (!word.startsWith("-")) { others.push(rest[index]!); continue; }
    if (/^-\d+$/.test(word) && takes.at === "revisions") continue;
    const [option, ...value] = word.split("=");
    // A value can also be written onto a short option (`-n5`).
    const is = options.get(option!) ?? (options.get(word.slice(0, 2)) === "value" ? "alone" : undefined);
    if (!is) return [];
    if (is === "lists" || (is === "object" && takes.objectsList)) lists = true;
    if (value.length || is === "alone" || is === "lists") continue;
    index++;
    if (is === "object" && index < rest.length) objects.push(rest[index]!);
  }
  if (lists || takes.at === "none") return objects;
  const paths = others.findIndex((at) => !REVISION.test(words[at]!));
  const [from, to] = { every: [0, Infinity], first: [0, 1], beside: [0, ended || others.length > 1 ? 1 : 0], second: [1, 2], later: [1, Infinity], sources: [1, Infinity], revisions: [0, paths < 0 ? Infinity : paths + 1] }[takes.at]!;
  return [...objects, ...others.slice(from, to).filter((at) => takes.at !== "sources" || words[at]!.includes(":"))];
}
const idsOf = (word: string): Range[] => [...word.split(":")[0]!.matchAll(IDS)].map(({ index, 0: id }) => ({ start: index, end: index + id.length }));
/** Which words of a command name a file that runs: the program by its path, and the script it is given. */
const filesOf = (words: readonly string[]): number[] => [...(words[0]?.includes("/") ? [0] : []), ...(scriptAtStart(words)?.length === 2 ? [1] : [])];

const within = ({ start, end }: Range, ranges: readonly Range[]) => ranges.some((one) => one.start <= start && end <= one.end);
/** Whether a text looks random in a place that is none of these. */
const randomBut = (text: string, known: readonly Range[], from = 0) => randomRanges(text).some(({ start, end }) => !within({ start: from + start, end: from + end }, known));

/** For each of a command's words, given as a list, whether it is known what it is, all of it. */
export function knownWords(words: readonly unknown[]): boolean[] {
  const texts = words.map((word) => (typeof word === "string" ? word : "-"));
  const [files, objects] = [filesOf(texts), objectsOf(texts)];
  return texts.map((text, index) => files.includes(index) || (objects.includes(index) && !randomBut(text, idsOf(text))));
}

/** A word as written, with its text where nothing in it is escaped or expanded. */
const QUOTED = /^(?:'([^']*)'|"([^"\\$`]*)"|([^"'\\$`]*))$/;
/** Where a command, as a text, has what is known. None where it cannot be read as one. */
function knownIn(text: string, from = 0, depth = 0): Range[] {
  let script: Script & { errors?: readonly unknown[] };
  try { script = parse(text) as Script & { errors?: readonly unknown[] }; } catch { return []; }
  if (script.errors?.length) return [];
  const found: Range[] = [];
  const visit = (node: SyntaxNode): void => {
    if (node.type === "Command") {
      const { name, suffix = [] } = node as unknown as { name?: { type: string; pos: number; end: number }; suffix?: { type: string; pos: number; end: number }[] };
      const written = [...(name ? [name] : []), ...suffix.filter(({ type }) => type === "Word")].map(({ pos, end }) => {
        const [, single, double, plain] = QUOTED.exec(text.slice(pos, end)) ?? [];
        // One that is not followed can be an option, so what comes after it is not known either.
        return { text: single ?? double ?? plain ?? "-", start: from + pos + (plain === undefined ? 1 : 0), quoted: (single ?? double) !== undefined };
      });
      const words = written.map((word) => word.text);
      for (const at of filesOf(words)) found.push({ start: written[at]!.start, end: written[at]!.start + words[at]!.length });
      for (const at of objectsOf(words)) for (const { start, end } of idsOf(words[at]!)) found.push({ start: written[at]!.start + start, end: written[at]!.start + end });
      // A script given to a shell whole, in quotes.
      if (depth < 3 && SHELLS.has(programOf(words) ?? "")) written.forEach((word, at) => { if (word.quoted && /^-[a-z]*c$/.test(words[at - 1] ?? "")) found.push(...knownIn(word.text, word.start, depth + 1)); });
    }
    forEachChild(node, visit);
  };
  visit(script as SyntaxNode);
  return found;
}

/** The parts of a command that stand alone. */
const PART = /[^\s"'`;|&<>(){}[\]$,:@]+/g;
const NAME = /-{0,2}[A-Za-z_][\w.-]*=/y;
/** A name that a shell can give a value, and a value after it: more than signs that fill up encoded text. */
const VARIABLE = /^[A-Za-z_]\w*=$/;
const GIVEN = /=*[^=\s;|&<>)]/y;
/**
 * Where the value of a part begins, after the names before it (`--env=KEY=…`). Encoded text can end with the same sign that
 * comes after a name (`…Zg==`), so what looks random is never taken for a name: the value begins with it. What only begins
 * like a known key (`sk-abc==`, `pk_id=1`) is a name where a shell reads it as one and it is given something.
 */
function valueAt(text: string, start: number): number {
  for (let at = start; ; at = NAME.lastIndex) {
    NAME.lastIndex = at;
    const name = NAME.exec(text)?.[0];
    if (!name || looksRandom(name)) return at;
    GIVEN.lastIndex = NAME.lastIndex;
    if (secretKind("", name) === "token" && !(VARIABLE.test(name) && GIVEN.test(text))) return at;
  }
}
/**
 * The parts of a command that look like a key, each to be hidden alone, so that the command around them stays. A web
 * address is left to who hides only the secret parts of one. `isPath`: whether a part is a path that the call is known to use.
 * `whole`: not for the end of a command whose middle is left out, as what a word is there depends on what came before it.
 */
export function randomParts(text: string, isPath: (part: string) => boolean, whole = true): Range[] {
  if (!looksRandom(text) && secretKind("", text) !== "token") return [];
  // The folders that what is sent to the model does not name: words like any other, not a redirection.
  const known = [...(whole ? knownIn(text.replace(/<(project|home|user|host)>/g, "_$1_")) : []), ...[...text.matchAll(URL)].map(({ index, 0: address }) => ({ start: index, end: index + address.length }))];
  return [...text.matchAll(PART)].flatMap(({ index, 0: part }) => {
    const start = valueAt(text, index);
    const value = text.slice(start, index + part.length);
    return (randomBut(value, known, start) && !isPath(value)) || (start === 0 && secretKind("", value) === "token") ? [{ start, end: index + part.length }] : [];
  });
}
