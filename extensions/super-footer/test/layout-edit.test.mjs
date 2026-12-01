import assert from "node:assert/strict";
import test from "node:test";

import { addRow, nudge, ordered, place, placesOf, putAway, removeEmptyRow, hop, shift, whereIs, withOthers } from "../layout-edit.ts";

const ROWS = [
  { left: ["cwd", "git.branch"], right: ["model"] },
  { left: ["context"], right: ["*"] },
];

test("places are numbered left then right of each row, rows above the input box first", () => {
  const rows = [...ROWS, { left: ["time"], right: [], above: true }];
  assert.deepEqual(ordered(rows), [2, 0, 1]);
  assert.deepEqual(placesOf(rows).slice(0, 3), [{ row: 2, side: "left" }, { row: 2, side: "right" }, { row: 0, side: "left" }]);
});

test("a module goes to the end of a place, out of where it was; to a place that is not there, nothing", () => {
  assert.deepEqual(place(ROWS, "cwd", 4), [{ left: ["git.branch"], right: ["model"] }, { left: ["context"], right: ["*", "cwd"] }]);
  assert.deepEqual(place(ROWS, "pr", 1), [{ left: ["cwd", "git.branch", "pr"], right: ["model"] }, { left: ["context"], right: ["*"] }], "one not shown is shown");
  assert.equal(place(ROWS, "cwd", 5), undefined);
  assert.deepEqual(ROWS[0].left, ["cwd", "git.branch"], "the rows given are left as they were");
});

test("a module moves one step in its place; at an end, or not shown, nothing", () => {
  assert.deepEqual(nudge(ROWS, "git.branch", -1)[0].left, ["git.branch", "cwd"]);
  assert.equal(nudge(ROWS, "cwd", -1), undefined);
  assert.equal(nudge(ROWS, "git.branch", 1), undefined);
  assert.equal(nudge(ROWS, "pr", 1), undefined);
});

test("* is never taken out, and stands where the footer draws it when no row names it: first on the right of the last row", () => {
  assert.equal(putAway(ROWS, "*"), undefined);
  assert.deepEqual(withOthers([{ left: ["cwd"], right: [] }, { left: ["context"], right: ["model"] }]), [{ left: ["cwd"], right: [] }, { left: ["context"], right: ["*", "model"] }]);
  assert.deepEqual(withOthers(ROWS), ROWS, "named: as it is");
});

test("a module is put away from every row; one not shown, nothing", () => {
  assert.deepEqual(putAway(ROWS, "model")[0], { left: ["cwd", "git.branch"], right: [] });
  assert.equal(whereIs(putAway(ROWS, "model"), "model"), undefined);
  assert.equal(putAway(ROWS, "pr"), undefined);
});

test("rows are added above or below up to three; only an empty row is removed, and never the last one", () => {
  const added = addRow(ROWS, true);
  assert.deepEqual(added.at(-1), { left: [], right: [], above: true });
  assert.equal(addRow(added, false), undefined, "three at most");
  assert.deepEqual(removeEmptyRow(added), ROWS);
  assert.equal(removeEmptyRow(ROWS), undefined, "no empty row");
  assert.equal(removeEmptyRow([{ left: [], right: [] }]), undefined, "the only row stays");
});

test("a module moves along its row, from its left side into its right side and back", () => {
  assert.deepEqual(shift(ROWS, "cwd", 1), [{ left: ["git.branch", "cwd"], right: ["model"] }, ROWS[1]]);
  assert.deepEqual(shift(ROWS, "git.branch", 1), [{ left: ["cwd"], right: ["git.branch", "model"] }, ROWS[1]], "into the right side, at its start");
  assert.deepEqual(shift(ROWS, "model", -1), [{ left: ["cwd", "git.branch", "model"], right: [] }, ROWS[1]], "into the left side, at its end");
  assert.equal(shift(ROWS, "cwd", -1), undefined, "the start of the row");
  assert.equal(shift(ROWS, "model", 1), undefined, "the end of the row: not into the next row");
  assert.equal(shift(ROWS, "time", 1), undefined, "not placed");
});

test("a module goes into the row drawn above or below, across the input box, on its side and as far along", () => {
  assert.deepEqual(hop(ROWS, "git.branch", 1), [{ left: ["cwd"], right: ["model"] }, { left: ["context", "git.branch"], right: ["*"] }], "at the end when the row is shorter");
  assert.deepEqual(hop(ROWS, "*", -1), [{ left: ["cwd", "git.branch"], right: ["*", "model"] }, { left: ["context"], right: [] }]);
  const rows = [...ROWS, { left: ["time"], right: [], above: true }];
  assert.deepEqual(hop(rows, "cwd", -1)[2], { left: ["cwd", "time"], right: [], above: true }, "the row above the input box is drawn first");
  assert.equal(hop(rows, "time", -1), undefined, "no row above the first");
  assert.equal(hop(ROWS, "context", 1), undefined, "no row below the last");
  assert.equal(hop(ROWS, "time", 1), undefined, "not placed");
});
