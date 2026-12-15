// The walk the open-dialogs test runs thousands of times: each one ends the sessions it started. Here, because that test
// runs only on demand, and a session left open by each walk fills the memory before it is done.
import assert from "node:assert/strict";
import test from "node:test";

import { words } from "../../extensions/shared/copy.ts";
import { openSessions } from "./support/fake-pi.mjs";
import { explore, seeded, walk } from "./support/open-dialogs.mjs";

test("a walk through the pages ends both its sessions, in the terminal too", async () => {
  const { box } = await seeded();
  const template = { box };
  assert.equal(openSessions(), 0, "sessions left open before the walk");
  await walk(template, [], undefined, () => undefined);
  await walk(template, [], undefined, () => undefined, false, true);
  assert.equal(openSessions(), 0, "sessions left open by a walk");
});

// In the terminal the folder picker is a list of the computer's folders, from the home folder and up with `..`: gone into,
// the walk would go through the whole disk, for nothing, as no row there is removed with d.
test("the terminal's walk reaches the folder picker and does not go into it", async () => {
  const { box } = await seeded();
  const picker = (dialog) => dialog?.title.split("\n").some((line) => line.startsWith(words.pick.current("")));
  const depths = 5;
  const edges = await explore({ box }, true, depths);
  // Reached with a depth left after it: there the walk would go into it, were it not kept out.
  assert.ok(edges.some((edge) => picker(edge.next) && edge.depth < depths - 1), "the folder picker is reached, with a depth left");
  assert.deepEqual(edges.filter((edge) => picker(edge.dialog)).map((edge) => edge.trail.join(" > ")), []);
  assert.equal(openSessions(), 0);
});
