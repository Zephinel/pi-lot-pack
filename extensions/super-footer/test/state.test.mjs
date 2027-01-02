// What the modules read from the session: the time spent in it.
import assert from "node:assert/strict";
import test from "node:test";

import { createUsageCache, readSnapshot } from "../state.ts";

const MINUTE = 60_000;
const START = Date.parse("2026-11-08T10:00:00.000Z");
const stamp = (minute) => new Date(START + minute * MINUTE).toISOString();
/** The time spent, in minutes, `now` minutes after the start, with entries made at these minutes. */
function spent(entries, now, live = {}, header = { timestamp: stamp(0) }) {
  const sessionManager = {
    getCwd: () => "/", getSessionId: () => "s", getLeafId: () => "l", getSessionName: () => undefined, getHeader: () => header,
    getEntries: () => entries.map(([minute, role, type = "message"]) => ({ type, timestamp: minute === undefined ? undefined : stamp(minute), message: { role } })),
  };
  const ctx = { sessionManager, model: undefined, getContextUsage: () => undefined, modelRegistry: { isUsingOAuth: () => false } };
  const data = { getGitBranch: () => null, getExtensionStatuses: () => new Map() };
  const snapshot = readSnapshot(ctx, data, { busy: false, turn: { startedAt: undefined, lastMs: undefined }, activity: { tools: [] }, ...live }, createUsageCache(), START + now * MINUTE);
  return snapshot.sessionMs === undefined ? undefined : snapshot.sessionMs / MINUTE;
}

test("the time of a session leaves out each break of more than 30 minutes, closed or open", () => {
  assert.equal(spent([], 12), 12, "no message yet");
  assert.equal(spent([[1, "user"], [3, "assistant"]], 20), 20);
  assert.equal(spent([[1, "user"], [3, "assistant"], [33, "user"], [34, "assistant"]], 34), 34, "30 minutes count");
  assert.equal(spent([[1, "user"], [3, "assistant"], [34, "user"], [35, "assistant"]], 35), 4, "31 minutes do not");
  assert.equal(spent([[1, "user"], [3, "assistant"], [3000, "user"], [3004, "assistant"]], 3010), 13, "opened again days later");
  assert.equal(spent([[1, "user"], [3, "assistant"]], 90), 3, "nothing new since");
});

test("what Pi and its tools worked on counts, however long it took", () => {
  assert.equal(spent([[1, "user"], [2, "assistant"], [62, "toolResult"], [102, "assistant"]], 102), 102);
  const live = { busy: true, turn: { startedAt: START + 1 * MINUTE, lastMs: undefined } };
  assert.equal(spent([[1, "user"], [41, undefined, "label"], [61, "assistant"]], 61), 61, "a label set meanwhile");
  assert.equal(spent([[1, "user"]], 61, live), 61, "a turn going on");
  assert.deepEqual([41, 50, 61].map((now) => spent([[1, "user"], [41, undefined, "label"]], now, live)), [41, 50, 61], "a label set in it");
  assert.equal(spent([[1, "user"], [2, "assistant"], [42, undefined, "label"]], 62, live), 62, "a label set while a tool runs");
  const resumed = { busy: true, turn: { startedAt: START + 3000 * MINUTE, lastMs: undefined } };
  assert.equal(spent([[1, "user"], [3, "assistant"]], 3001, resumed), 4, "a turn after a break: the break is not the turn's");
});

test("a session without a time in it has none to show, and a copied session's older messages take nothing away", () => {
  assert.equal(spent([], 5, {}, null), undefined);
  assert.equal(spent([[undefined, "user"]], 5), 5, "a message without its time");
  // The copy was made at 0: 5 minutes of the older messages, then the 4 since.
  assert.equal(spent([[-60, "user"], [-55, "assistant"], [2, "user"]], 4), 9);
});

test("a copied session counts no time twice: Pi writes its labels again after the messages, with their own times", () => {
  assert.equal(spent([[0, "user"], [18, "assistant"], [2, undefined, "label"]], 20, {}, { timestamp: stamp(20) }), 20);
  const entries = [[0, "user"], [40, "assistant"], [2, undefined, "label"], [90, "user"], [91, "toolResult"], [50, undefined, "custom"]];
  for (let turn = 0; turn < entries.length; turn++) {
    const order = [...entries.slice(turn), ...entries.slice(0, turn)];
    assert.deepEqual([spent(order, 95), spent(order.reverse(), 95)], [55, 55], "whatever their order in the file");
  }
  assert.equal(spent([[0, "user"], [18, "assistant"], [2, undefined, "label"], [21, "user"], [23, "assistant"]], 23, {}, { timestamp: stamp(20) }), 23);
});
