// Another sync running in a Pi folder, as a test makes it: the run lock, held once this resolves. Taking the lock reads
// and writes files, so a test that started it and went on without waiting raced it, and on a loaded machine its own
// sync took the lock first.
import assert from "node:assert/strict";

import { withRunLock } from "../run.ts";

/** Holds the run lock of `agentDir` from when it resolves; what it resolves to lets it go and waits until it is gone. */
export async function holdRunLock(agentDir) {
  let release;
  const holding = new Promise((resolve) => { release = resolve; });
  let taken;
  const held = new Promise((resolve) => { taken = resolve; });
  const lock = withRunLock(agentDir, () => { taken(); return holding; });
  assert.notEqual(await Promise.race([held, lock]), "busy", "another sync held the lock already");
  return async () => { release(); await lock; };
}
