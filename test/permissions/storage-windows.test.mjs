// Two Pi windows on the same files: random decisions, some made one at a time and some queued before the first is
// saved, some of whose saves fail; a window may move to another session while its saves are queued. After each step both
// read the files again. What must hold whatever the order:
//   - the files hold every saved decision, applied in the order saved: no window's later save undoes another's;
//   - each window sees, per thing, its own unsaved decision while nobody changed that thing on disk since, else the disk;
//   - what this version cannot read stays in the file as written;
//   - a window never shows a thing older than what it saved, even when reading the files fails right after the save
//     (a deny saved, then a read that failed, brought the allow back in memory).
// The things are those both windows share: a global and a project command rule, the saved level, two fields of the
// delegate, one name of the variable list; for one session in two windows, also a grant of the session and its level,
// which `forget` takes away.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

import { createRulesStore } from "../../src/permissions/rules/store.ts";
import { temporary } from "../support/temporary.mjs";

// A rule no window touches: every save keeps it. Saved settings are read whole or not
// at all, so the store can read it.
const STRAY = { prefix: ["z"], decision: "allow" };

for (const shared of [false, true]) {
  test(`two windows${shared ? " of one session" : ""}, random decisions, queued and failed saves: nothing saved is undone, an unsaved decision gives way, nothing unreadable is lost`, async () => {
    let seed = shared ? 77 : 4242;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const pick = (list) => list[Math.floor(random() * list.length)];
    const rule = (scope, word, value) => (value ? { kind: "add", scope, rule: { type: "command", prefix: [word], decision: value } } : { kind: "remove", scope, rule: { type: "command", prefix: [word], decision: "allow" } });
    /** One decision: the change, and what it does to each thing it is about. `seen` is the window's memory now. */
    function decision(seen) {
      const one = (thing, value, change) => ({ change, effects: [{ thing, value }] });
      switch (pick(["global", "project", "level", "bar", "quiet", "name", ...(shared ? ["session", "session", "slevel", "forget"] : [])])) {
        case "global": { const value = pick(["allow", "deny", null]); return one("global", value, rule("global", "x", value)); }
        case "project": { const value = pick(["allow", "ask", null]); return one("project", value, rule("project", "y", value)); }
        case "level": { const value = pick(["relaxed", "balanced", "strict"]); return one("level", value, { kind: "level", level: value }); }
        case "bar": { const value = pick(["high", "medium", "low"]); return one("bar", value, { kind: "delegate", settings: { bar: value } }); }
        case "quiet": { const value = pick([true, false]); return one("quiet", value, { kind: "delegate", settings: { quiet: value } }); }
        case "name": { const value = pick([true, false]); return one("name", value, value ? { kind: "assignable", add: ["MY_FLAG"] } : { kind: "assignable", remove: ["MY_FLAG"] }); }
        case "session": { const value = pick(["allow", "deny", null]); return one("session", value, rule("session", "w", value)); }
        case "slevel": { const value = pick(["relaxed", "strict", null]); return one("slevel", value, value ? { kind: "level", level: value, session: true } : { kind: "reset-level" }); }
        // What the window holds of the session's grants when it forgets them, and its level.
        default: return { change: { kind: "forget" }, effects: [...(seen.session !== null ? [{ thing: "session", value: null }] : []), { thing: "slevel", value: null }] };
      }
    }
    const START = { global: null, project: null, level: "balanced", bar: "high", quiet: false, name: false, ...(shared ? { session: null, slevel: null } : {}) };
    // What the files hold for each thing, as written: a value not written yet is not the default written (a decision
    // that writes the default is still somebody deciding anew). For a rule, a name and the session's, absent and taken
    // away read alike.
    const UNWRITTEN = { global: null, project: null, level: undefined, bar: undefined, quiet: undefined, name: false, ...(shared ? { session: null, slevel: null } : {}) };
    function seen(store) {
      const snapshot = store.current();
      const of = (scope, word) => snapshot.entries.find((entry) => entry.scope === scope && entry.rule.type === "command" && entry.rule.prefix?.[0] === word)?.rule.decision ?? null;
      return { global: of("global", "x"), project: of("project", "y"), level: snapshot.savedLevel, bar: snapshot.delegate.bar, quiet: snapshot.delegate.quiet === true, name: snapshot.assignable.includes("MY_FLAG"),
        ...(shared ? { session: of("session", "w"), slevel: snapshot.sessionLevel ?? null } : {}) };
    }

    const original = fs.writeFile;
    const originalRead = fs.readFile;
    let failing = 0;
    // Reading the rule files fails at random too, while windows decide: also right after a save that went through.
    let unreadable = 0;
    fs.writeFile = async (...args) => { if (String(args[0]).endsWith(".tmp") && random() < failing) throw Object.assign(new Error("injected"), { code: "EIO" }); return original(...args); };
    fs.readFile = async (...args) => { if (/(settings|grants)\.json$/.test(String(args[0])) && random() < unreadable) throw Object.assign(new Error("injected"), { code: "EIO" }); return originalRead(...args); };
    syncBuiltinESMExports();
    try {
      for (let round = 0; round < 120; round++) {
        const runtimeDir = await temporary("plp-windows-");
        const decisions = join(runtimeDir, "permissions", "state", "settings.json");
        await fs.mkdir(join(runtimeDir, "permissions", "state"), { recursive: true });
        await fs.writeFile(decisions, JSON.stringify({ format: 1, rules: { commands: [STRAY] } }));
        const context = (sessionId) => ({ cwd: "/work/p", projectRoot: "/work/p", sessionId });
        const windows = [];
        for (const name of ["a", "b"]) {
          const store = createRulesStore({ runtimeDir, home: "/homes/u" });
          const id = shared ? "same" : name;
          await store.load(context(id));
          windows.push({ name, id, store, unsaved: {} });
        }
        const disk = { ...UNWRITTEN };
        const effective = () => Object.fromEntries(Object.entries(disk).map(([thing, value]) => [thing, value === undefined ? START[thing] : value]));
        for (let step = 0; step < 10; step++) {
          const window = pick(windows);
          const how = pick(["one", "one", "queued", ...(shared ? [] : ["moved"])]);
          failing = pick([0, 0.3, 0.6]);
          unreadable = pick([0, 0, 0.5]);
          // Decided one after the other, without waiting; each is saved in turn.
          const made = [];
          let mind = seen(window.store);
          for (let count = how === "one" ? 1 : 2 + Math.floor(random() * 2); count > 0; count--) {
            const next = decision(mind);
            made.push({ ...next, result: window.store.apply(next.change) });
            mind = seen(window.store);
          }
          if (how === "moved") { window.id = `${window.name}${step}`; await window.store.load(context(window.id)); }
          for (const item of made) item.saved = (await item.result).saved;
          unreadable = 0;
          // Before anything is read again: what this window decided last about a thing, and saved, is what it shows.
          const shows = seen(window.store);
          for (const [index, item] of made.entries()) {
            if (!item.saved) continue;
            for (const { thing, value } of item.effects) if (!made.slice(index + 1).some((other) => other.effects.some((effect) => effect.thing === thing))) assert.deepEqual(shows[thing], value, `round ${round} step ${step}: ${window.name} saved ${thing} = ${JSON.stringify(value)}, shows ${JSON.stringify(shows[thing])}`);
          }
          // The model. A decision replaces this window's unsaved one about the same thing; a failed one holds, from what
          // the disk held when it was made, moved forward by a decision of this window about the same thing saved before it.
          const before = { ...disk };
          for (const [index, item] of made.entries()) {
            for (const { thing, value } of item.effects) {
              delete window.unsaved[thing];
              const later = made.slice(index + 1).some((other) => other.effects.some((effect) => effect.thing === thing));
              if (item.saved) disk[thing] = value;
              else if (!later) {
                const earlier = made.slice(0, index).filter((other) => other.saved && other.effects.some((effect) => effect.thing === thing)).at(-1);
                window.unsaved[thing] = { value, base: earlier ? earlier.effects.find((effect) => effect.thing === thing).value : before[thing] };
              }
            }
          }
          // A window that moved to another session leaves what it had not saved behind.
          if (how === "moved") window.unsaved = {};
          // Both read the files again; an unsaved decision about a thing changed on disk since gives way for good.
          failing = 0;
          for (const other of windows) {
            await other.store.load(context(other.id));
            for (const [thing, held] of Object.entries(other.unsaved)) if (disk[thing] !== held.base) delete other.unsaved[thing];
          }
          const label = `round ${round} step ${step}: ${window.name} ${how} ${JSON.stringify(made.map((item) => [item.change, item.saved]))}`;
          const fresh = createRulesStore({ runtimeDir, home: "/homes/u" });
          await fresh.load(context(shared ? "same" : "fresh"));
          assert.deepEqual(seen(fresh), effective(), `the files: ${label}`);
          for (const other of windows) {
            const expected = effective();
            for (const [thing, held] of Object.entries(other.unsaved)) expected[thing] = held.value;
            assert.deepEqual(seen(other.store), expected, `window ${other.name}: ${label}`);
          }
        }
        const kept = JSON.parse(await fs.readFile(decisions, "utf8"));
        assert.deepEqual(kept.rules.commands.find((rule) => rule.prefix[0] === "z"), STRAY, `round ${round}: the rule no window touched`);
      }
    } finally {
      fs.writeFile = original;
      fs.readFile = originalRead;
      syncBuiltinESMExports();
    }
  });
}
