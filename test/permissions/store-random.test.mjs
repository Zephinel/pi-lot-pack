// One store, random decisions, random write failures. Whatever was saved or not, this session's
// memory must equal its decisions applied in order to what was on disk at the start: that is what
// "it holds for this session" means. The check is weak on rare patterns (one known bug needed
// thousands of rounds to show up), so it stands beside store-sequences.test.mjs, not instead of it.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

import { createRulesStore } from "../../src/permissions/rules/store.ts";
import { temporary } from "../support/temporary.mjs";

for (const [name, focus, rounds, start] of [["every kind of decision", false, 250, 9127], ["one session grant, with forget and levels", true, 400, 7]]) {
  test(`random decisions and failures: ${name}`, async () => {
    let seed = start;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const pick = (list) => list[Math.floor(random() * list.length)];
    // "session" as the fifth argument keeps to one key in the session scope, where forget and re-granting meet.
    const SCOPES = focus ? ["session"] : ["session", "project", "global"], KEYS = focus ? ["x"] : ["x", "y"], LEVELS = ["pass", "relaxed", "balanced", "strict"];
    function randomChange() {
      const kind = pick(focus ? ["add", "add", "remove", "forget", "forget", "session-level", "reset-level"] : ["add", "add", "add", "remove", "remove", "forget", "level", "level", "session-level", "reset-level"]);
      if (kind === "add") return { kind, scope: pick(SCOPES), rule: { type: "command", prefix: [pick(KEYS)], decision: pick(["allow", "deny", "ask"]) } };
      if (kind === "remove") return { kind, scope: pick(SCOPES), rule: { type: "command", prefix: [pick(KEYS)], decision: "allow" } };
      if (kind === "level") return { kind, level: pick(LEVELS) };
      if (kind === "session-level") return { kind: "level", level: pick(LEVELS), session: true };
      return { kind };
    }
    function model(state, change) {
      if (change.kind === "add") state[change.scope][change.rule.prefix[0]] = change.rule.decision;
      else if (change.kind === "remove") delete state[change.scope][change.rule.prefix[0]];
      else if (change.kind === "forget") { state.session = {}; state.sessionLevel = undefined; }
      else if (change.kind === "reset-level") state.sessionLevel = undefined;
      else if (change.kind === "level" && change.session) state.sessionLevel = change.level;
      else if (change.kind === "level") state.level = change.level;
    }
    function seen(store) {
      const snapshot = store.current();
      const state = { session: {}, project: {}, global: {}, sessionLevel: snapshot.sessionLevel, level: snapshot.savedLevel };
      for (const entry of snapshot.entries) if (entry.rule.type === "command" && state[entry.scope]) state[entry.scope][entry.rule.prefix[0]] = entry.rule.decision;
      return state;
    }
    const original = fs.writeFile;
    let failing = 0;
    fs.writeFile = async (...args) => { if (String(args[0]).endsWith(".tmp") && random() < failing) throw Object.assign(new Error("injected"), { code: "EIO" }); return original(...args); };
    syncBuiltinESMExports();
    let time = 1_000_000;
    try {
      for (let round = 0; round < rounds; round++) {
        const runtimeDir = await temporary("plp-fuzz-");
        const open = async () => { const store = createRulesStore({ runtimeDir, home: "/homes/u", now: () => time }); await store.load({ cwd: "/work/p", projectRoot: "/work/p", sessionId: "s1" }); return store; };
        failing = 0;
        const seedStore = await open();
        const expected = { session: {}, project: {}, global: {}, sessionLevel: undefined, level: "balanced" };
        for (let i = 0; i < 3; i++) { const change = randomChange(); await seedStore.apply(change); model(expected, change); }
        const store = await open();
        failing = pick([0.3, 0.5, 0.8]);
        const changes = Array.from({ length: 2 + Math.floor(random() * 6) }, randomChange);
        const batched = random() < 0.5;
        const pending = [];
        for (const change of changes) { const result = store.apply(change); model(expected, change); if (batched) pending.push(result); else await result; }
        await Promise.all(pending);
        failing = 0;
        time += 300; await store.checkStale();
        assert.deepEqual(seen(store), expected, `round ${round}, ${batched ? "queued together" : "one by one"}: ${changes.map((change) => JSON.stringify(change)).join(" ")}`);
      }
    } finally {
      fs.writeFile = original;
      syncBuiltinESMExports();
    }
  });
}
