// The published copy of this repository holds code, tests and the extensions' guides, not the development documents.
// What it says stands on its own: no file points to a document, a decision or a review that a reader cannot open.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { historyName, internalReferences, PUBLIC_DOCS, publishedFiles, scan } from "../scripts/public-files.mjs";
import { readsSource } from "./support/mutation.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("no published file points to a development record, and no name tells the history of the work", { skip: readsSource }, () => {
  assert.deepEqual(scan(root), []);
});

test("the scan finds each kind of reference, and leaves ordinary words alone", () => {
  const found = (text, file = "src/x.ts") => internalReferences(file, text).map(([, what]) => what);
  for (const [text, what] of [
    ["// The gate asks (D60).", "a decision number"],
    ["// As D-199 says.", "a decision number"],
    ["// See decision 199.", "a decision number"],
    ['const why = "D12";', "a decision number"],
    ['const why = "D7";', "a decision number"],
    ['const note = pitch("D4");', "a decision number"],
    ["// Measured on 2026-11-14 on a slow machine.", "a date in a comment"],
    [" * checked 2026-10-18 against the manual.", "a date in a comment"],
    ["const limit = 5; // measured 2026-11-14", "a date in a comment"],
    ["const limit = 5;// measured 2026-11-14", "a date in a comment"],
    ["// As audit A-07 said.", "an audit finding"],
    ["// The order of plan section 3.", "a section of the plan"],
    ["// See plan line 280.", "a section of the plan"],
    ["// See plan.md.", "a section of the plan"],
    ["// From scope table 2.1.", "a scope table reference"],
    ["// From scope table section 12.", "a scope table reference"],
    ["// Keeps the question (sb-04).", "an internal requirement id"],
    ["// Another session changed it (BG-2).", "an internal requirement id"],
    ["// Strict never lets it decide (Q9).", "an internal requirement id"],
    ["// From A/B run 4.", "an internal test or gate reference"],
    ["// Protected by hard gate 6.", "an internal test or gate reference"],
    ["// Drawn as design 9 says.", "a section of the design"],
    ["// How to write them: docs/wording.md.", "a development document"],
    ["// Kept for roadmap item 30.", "the roadmap"],
    ["// On one line (user, 2026-10-23).", "who said it when"],
    ["// Codex review of the TUI changes, 2026-10-23: the row was cut.", "who said it when"],
  ]) assert.deepEqual(found(text), [what], text);
  for (const text of ["// The plan a transfer is made from.", "// Key D: down.", "const id = \"del-04\";", "// 1D60 is no number.", "const day = \"2026-11-05T12:00:00.000Z\";", "// Decisions are made once."]) assert.deepEqual(found(text), [], text);
  // A block comment's lines that do not start with `*` are comment too, and the code after it is not.
  assert.deepEqual(internalReferences("x.ts", "/* measured on\n   2026-11-14 on a slow machine */\nconst day = \"2026-11-05\";").map(([line, what]) => [line, what]), [[2, "a date in a comment"]]);
  assert.deepEqual(found("writeFileSync(join(project, \"AGENTS.md\"), text);", "test/permissions/hidden-values.test.mjs"), [], "a fixture's file name is data");
  assert.deepEqual(found("See [limits](../../docs/permissions/limits.md)."), [], "a published document is no development one");
  assert.deepEqual(found("See [design](../../docs/super-footer/design.md)."), ["a section of the design"]);
  // A note's name is data in the file of the sounds' tunes, and only there.
  assert.deepEqual(found('mix(out, piano("D5", 0.5), 0);', "scripts/notifier-sounds.mjs"), []);
  assert.deepEqual(found("// As D7 says.", "scripts/notifier-sounds.mjs"), ["a decision number"]);
  assert.deepEqual(found('// As D7 says, "D4" is a note.', "scripts/notifier-sounds.mjs"), ["a decision number"], "the data is left out, not its line");
});

test("a name that tells the history of the work is found; a name that says what a file holds is not", () => {
  for (const name of ["test/review-2026-11-01.test.mjs", "test/tui-review.test.mjs", "test/corpus/round2.jsonl", "scripts/migrate-d142.mjs"]) assert.ok(historyName(name), name);
  for (const name of ["test/page-layout.test.mjs", "extensions/super-footer/modules/usage.ts", "test/corpus/scope-table.jsonl"]) assert.equal(historyName(name), false, name);
});

test("what stays in development is not published", { skip: readsSource }, () => {
  const files = publishedFiles(root);
  for (const kept of ["scripts/export-public.mjs", "scripts/docs-checks.mjs", "test/docs-checks.test.mjs"]) assert.equal(files.includes(kept), false, kept);
  assert.ok(files.includes("test/internal-references.test.mjs"));
  assert.deepEqual(files.filter((file) => file.startsWith("docs/")).sort(), [...PUBLIC_DOCS].sort(), "of the documents, only those for users");
  assert.equal(files.some((file) => file.includes("node_modules/")), false);
  for (const kept of ["scripts/migrate-folder.mjs", "test/permissions/migrate-folder.test.mjs"]) assert.equal(files.includes(kept), false, kept);
});
