// The walk the open-dialogs test runs thousands of times: each one ends the sessions it started. Here, because that test
// runs only on demand, and a session left open by each walk fills the memory before it is done.
import assert from "node:assert/strict";
import test from "node:test";

import { openSessions } from "./support/fake-pi.mjs";
import { seeded, walk } from "./support/open-dialogs.mjs";

test("a walk through the pages ends both its sessions, in the terminal too", async () => {
  const { box } = await seeded();
  const template = { box };
  assert.equal(openSessions(), 0, "sessions left open before the walk");
  await walk(template, [], undefined, () => undefined);
  await walk(template, [], undefined, () => undefined, false, true);
  assert.equal(openSessions(), 0, "sessions left open by a walk");
});
