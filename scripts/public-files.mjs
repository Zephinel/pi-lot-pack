// Which files of this repository are published, and what they must not say. The published copy holds code, tests, the
// extensions' own guides and the documents for users in `PUBLIC_DOCS`; the development documents beside them in `docs/`
// are not in it, so a comment that points to one points to nothing. A comment says the reason itself.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

/** The documents for users: published from `docs/`, where the development documents stay unpublished beside them. */
export const PUBLIC_DOCS = [
  "docs/configuration.md",
  "docs/permissions/limits.md",
  "docs/permissions/settings-page.md",
  "docs/super-footer/looks.md",
  "docs/super-footer/settings-page.md",
  "docs/notifier/settings.md",
  "docs/notifier/reference.md",
  "docs/sync/reference.md",
];

/** Folders and files published as they are. */
export const PUBLISHED = ["extensions", "src", "test", "scripts", "package-lock.json", "tsconfig.json", "stryker.config.mjs", "THIRD_PARTY_NOTICES.md", ".node-version", ...PUBLIC_DOCS];

/** Paths under a published folder that stay in development: tools for the documents and the publishing itself. */
export const KEPT_BACK = [
  "scripts/docs-checks.mjs",
  "scripts/export-public.mjs",
  "test/docs-checks.test.mjs",
  // A one-off conversion of the maintainer's own settings files from before the current format.
  "scripts/migrate-settings-d142.mjs",
  "test/permissions/migrate-settings.test.mjs",
  // The one-off move of the maintainer's own files to the folder named after the package.
  "scripts/migrate-folder.mjs",
  "test/permissions/migrate-folder.test.mjs",
  // The one-off rename of the notifier's files, for the maintainer's own machines; the move below uses it.
  "scripts/migrate-notifier-name.mjs",
  "test/migrate-notifier-name.test.mjs",
  // The one-off move of the maintainer's own machines from their earlier sync tool.
  "scripts/migrate-from-old-sync.mjs",
  "test/migrate-from-old-sync.test.mjs",
  // Starts a new extension in the maintainer's own layout of repositories.
  "scripts/add_new_extension.sh",
  "test/add-new-extension-script.test.mjs",
];

const SKIPPED_FOLDERS = new Set(["node_modules", ".stryker"]);

/** The published paths under `root`, relative and with `/`. */
export function publishedFiles(root) {
  const out = [];
  const walk = (path) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    const name = relative(root, path).split("\\").join("/");
    if (KEPT_BACK.includes(name)) return;
    if (stat.isDirectory()) {
      for (const entry of readdirSync(path).sort()) if (!SKIPPED_FOLDERS.has(entry) && entry !== ".DS_Store") walk(join(path, entry));
    } else out.push(name);
  };
  for (const entry of PUBLISHED) walk(join(root, entry));
  return out;
}

/**
 * What points to a development document or record: a decision number, a section of the plan or the design, a document
 * path, a roadmap item, a review finding's id, or who said something when. Each is [what it is, pattern].
 */
export const INTERNAL = [
  ["a decision number", /\bD-?\d{1,3}\b|\b[Dd]ecisions?\s+#?\d{1,3}\b/],
  ["an audit finding", /\bA-\d{2}\b/],
  ["a section of the plan", /\bplan\.md\b|\bplan (?:section |line )?\d+(?:\.\d+)*\b/i],
  ["a scope table reference", /\bscope table\s+(?:section\s+)?\d+(?:\.\d+)*\b/i],
  ["an internal requirement id", /(?<![a-z0-9-])(?:sb-\d{2}|rdy-\d{2}|dom-\d{2}|st-\d{2}|BG-\d+|Q\d{1,2})\b/],
  ["an internal test or gate reference", /\b(?:A\/B run\s+\d+|hard gate\s+\d+)\b/i],
  ["a section of the design", /\bdesign \d+(?:\.\d+)*\b|\bdesign\.md\b|\bdesign board\b|\bthe board's\b/i],
  ["a development document", /\bdocs\/(?:permissions|roadmap|history|super-footer|adr|reviews?|decisions|log|tui|wording|review-queue|README)\b|\b(?:tui|wording|decisions|principles|review-guide|round-2-scope|review-queue)\.md\b|\bAGENTS\.md\b|\bCURRENT_STAGE\b/],
  ["the roadmap", /\broadmap\b|路线图/i],
  ["who said it when", /\b(?:user|users|review|reviews|Codex|agy|Claude|trial|real use|real Pi|audit|UI review|walk-through)\b[^\n()]{0,40}\b20\d\d-\d\d-\d\d\b|\b20\d\d-\d\d-\d\d\b[^\n()]{0,12}\b(?:review|audit|report|trial|walk)/i],
  ["a review and its findings", /\bre-?reviews?\b|\breviews? (?:of )?(?:[0-9a-f]{7,40}|[A-Z]{1,2}-?\d)|\b(?:Codex|Claude|agy)(?:'s)? (?:\w+ )?(?:review|verification|verify)\b|\b(?:first|second|third|fourth|fifth|sixth|seventh|final|independent|closing) (?:\w+ )?reviews?\b|\breview(?:'s)? finding|\bfinding of the review|\breview queue\b|\bverification round\b|\((?:the |a |its )?(?:re-?)?review\b|\((?:Codex|Claude|agy)(?:'s)?(?:,|\s+(?:review|verification|first|second|third|round))/i],
];

/** What a file may name as data, not as a reference: [file, pattern of the data]. Only the data is left out of the scan, not the rest of its line. */
export const DATA = [
  // Fixtures name files a project has; the extension must treat them like any other file.
  ["test/permissions/hidden-values.test.mjs", /AGENTS\.md/],
  ["test/permissions/corpus/delegate.jsonl", /"upload": "plan\.md"/],
  // The tunes of the notifier's sounds name their notes: "D4" is a pitch.
  ["scripts/notifier-sounds.mjs", /["']D\d["']/],
  // Pi reads a file of this name in its own folder.
  ["src/permissions/rules/directories.ts", /"AGENTS\.md"/],
  ["test/permissions/pi-folders.test.mjs", /"AGENTS\.md"/],
];

const COMMENT = /^\s*(?:\/\/|\*|\/\*|#)/;

/**
 * The comment text of each line: a line comment, a trailing `//` comment, and every line of a block comment, the ones
 * that do not start with `*` too. A `//` or `/*` inside a string is read as a comment as well; that errs on the side of
 * reading too much.
 */
export function commentsOf(lines) {
  let inBlock = false;
  return lines.map((line) => {
    if (COMMENT.test(line) && !/^\s*\/\*/.test(line) && !inBlock) return line;
    let said = "";
    let rest = line;
    while (rest) {
      if (inBlock) {
        const end = rest.indexOf("*/");
        said += ` ${end === -1 ? rest : rest.slice(0, end)}`;
        if (end === -1) break;
        inBlock = false;
        rest = rest.slice(end + 2);
        continue;
      }
      const block = rest.search(/\/\*/);
      const lineComment = rest.search(/(?<!:)\/\//); // not the `//` of an address
      if (lineComment !== -1 && (block === -1 || lineComment < block)) { said += ` ${rest.slice(lineComment)}`; break; }
      if (block === -1) break;
      inBlock = true;
      rest = rest.slice(block + 2);
    }
    return said;
  });
}
const DATE = /\b20\d\d-\d\d-\d\d\b/;

/** Files whose text is not prose: a lock file is hashes and versions; the scan and its test name what it looks for. */
const NOT_PROSE = new Set(["package-lock.json", "scripts/public-files.mjs", "test/internal-references.test.mjs"]);

/** Each [line number, what it is, line] of `text` that points to a development record. */
export function internalReferences(file, text) {
  const found = [];
  // A path to a published document is not a reference to a development one.
  const lines = text.split("\n").map((line) => PUBLIC_DOCS.reduce((said, doc) => said.replaceAll(doc.slice("docs/".length), "<published document>"), line));
  // A comment wraps: a reference can begin on one line and end on the next, so each line is read with the words of
  // the next one, its comment marks taken off. What starts on the next line is reported there.
  const words = (line) => (line ?? "").replace(/^\s*(?:\/\/+|\*|#)\s?/, "");
  // Code has block and trailing comments; in any other file only a line that starts as a comment is one.
  const comments = /\.(?:[cm]?[jt]s)$/.test(file) ? commentsOf(lines) : lines.map((line) => (COMMENT.test(line) ? line : ""));
  const data = DATA.filter(([path]) => path === file).map(([, pattern]) => new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`));
  const withoutData = (text) => data.reduce((left, pattern) => left.replace(pattern, ""), text ?? "");
  lines.forEach((original, index) => {
    const line = withoutData(original);
    const joined = `${line} ${words(withoutData(lines[index + 1]))}`;
    let said = false;
    for (const [what, pattern] of INTERNAL) {
      const match = new RegExp(pattern.source, pattern.flags.replace("g", "")).exec(joined);
      if (match && match.index < line.length) { found.push([index + 1, what, original.trim()]); said = true; break; }
    }
    // A date in a comment is when someone said or saw something: the reason is what the comment is for, and a measure
    // names what it was measured with. A date in the code itself is data, as a test's fixture has it.
    if (!said && DATE.test(withoutData(comments[index]))) found.push([index + 1, "a date in a comment", original.trim()]);
  });
  return found;
}

/** A file name that tells the history of the work rather than what the file holds. */
export function historyName(file) {
  return /20\d\d-\d\d-\d\d|(?:^|[-/])(?:review|round\d*|phase\d*|d\d{2,3})(?:[-.]|$)/i.test(file.split("/").pop());
}

/** Text files only: the rest is read as bytes. */
export function isText(file) {
  return !/\.(?:zip|png|jpe?g|gif|webp|ico|woff2?|wav)$/i.test(file);
}

export function scan(root) {
  const problems = [];
  for (const file of publishedFiles(root)) {
    if (historyName(file)) problems.push(`${file}: the name tells the history of the work, not what it holds`);
    if (!isText(file) || NOT_PROSE.has(file)) continue;
    for (const [line, what, text] of internalReferences(file, readFileSync(join(root, file), "utf8"))) problems.push(`${file}:${line}: ${what}: ${text.slice(0, 160)}`);
  }
  return problems;
}

// As a URL, so that a path with a space or a letter outside ASCII is the same on both sides.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = scan(process.argv[2] ?? ".");
  for (const problem of problems) console.log(problem);
  console.error(`${problems.length} found`);
  process.exitCode = problems.length ? 1 : 0;
}
