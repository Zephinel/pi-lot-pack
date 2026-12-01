// Every file this extension keeps is changed under one lock across Pi processes, from what it holds then, so that
// what another Pi window saved meanwhile stays. Each test holds the lock in another process, as another Pi window would,
// changes the file while holding it, and lets go: the save that waited keeps both. A save waits for the lock without
// letting anything else in its own window run (as Pi's settings do), so the other window must be another process.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createKept } from "../../src/permissions/storage/kept.ts";
import { anotherSaves, meanwhile } from "../support/another-window.mjs";
import { temporary } from "../support/temporary.mjs";

/** Runs `save` while another Pi holds the file and writes `text` into it; resolves to what `save` resolved to. */
async function whileAnotherSaves(file, text, save) {
  return (await meanwhile([await anotherSaves(file, text)], save)).result;
}
/** The file of looks at tools' code, kept as `createInvestigations` keeps it (investigate.ts): each change replaces one tool's entry. */
const looksIn = (file) => {
  const kept = createKept({ investigations: { file, version: true } });
  const change = (tool, value) => kept.apply([{ document: "investigations", write: { path: ["items"], entry: tool, ...(value ? { value } : {}) } }]).outcome;
  return { put: (item) => change(item.tool, item), remove: (tool) => change(tool), load: async () => JSON.parse(await readFile(file, "utf8")).items };
};
const place = async (name, text) => {
  const file = join(await temporary("plp-files-"), name);
  await writeFile(file, text);
  return file;
};

test("a look at one tool saved here keeps another window's look at another tool", async () => {
  const item = (tool) => ({ tool, source: "npm:x", schema: "s", params: [], roots: [], model: "m", thinking: "off", state: "done", started: "2026-10-25T00:00:00Z" });
  const file = await place("investigations.json", JSON.stringify({ version: 1, items: [] }));
  const store = looksIn(file);
  assert.equal(await whileAnotherSaves(file, JSON.stringify({ version: 1, items: [item("other")] }), () => store.put(item("mine"))), "saved");
  assert.deepEqual((await store.load()).map((saved) => saved.tool).sort(), ["mine", "other"]);
});

// The lock keeps one writer at a time, but not the order of one window's own writes. A result
// saved, then dropped by the user, came back once both waited on the lock and the save went last. Every write to a file
// from this window goes in the order it was asked for (as npm's write-file-atomic queues writes to one file), and a read
// waits for those asked for before it.
test("one window's writes to a file go in the order asked, whoever holds the lock meanwhile; a read waits for them", async () => {
  const item = (tool, state) => ({ tool, source: "npm:x", schema: "s", params: [], roots: [], model: "m", thinking: "off", state, started: "2026-10-25T00:00:00Z" });
  const file = await place("investigations.json", JSON.stringify({ version: 1, items: [] }));
  const store = looksIn(file);
  // Another window holds the file while this one saves, edits and drops results, each pair asked in that order.
  const other = await anotherSaves(file);
  const asked = [];
  const { result: loaded } = await meanwhile([other], () => {
    for (let index = 0; index < 12; index++) {
      asked.push(store.put(item(`tool${index}`, "running")), store.put(item(`tool${index}`, "done")));
      if (index % 2) asked.push(store.remove(`tool${index}`));
    }
    return { loading: store.load() };
  });
  assert.ok((await Promise.all(asked)).every((outcome) => outcome === "saved"), "every write saved");
  const kept = JSON.parse(await readFile(file, "utf8")).items;
  assert.deepEqual(kept.map((entry) => `${entry.tool}:${entry.state}`), [0, 2, 4, 6, 8, 10].map((index) => `tool${index}:done`), "the last write asked for each tool is what the file holds: none dropped comes back");
  assert.deepEqual((await loaded.loading).map((entry) => entry.tool), kept.map((entry) => entry.tool), "a read asked after the writes sees them");
});

test("allows counted in two windows add up; a name reset here goes from the file, not only from this window", async () => {
  const { createAssignableCounts } = await import("../../src/permissions/assignable-counts.ts");
  const file = await place("variables.json", JSON.stringify({ counts: { FOO: 1 } }));
  const first = createAssignableCounts(file);
  const second = createAssignableCounts(file);
  first.add(["FOO"]);
  second.add(["FOO"]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).counts, { FOO: 3 });
  assert.equal(second.count("FOO"), 3, "what the file says now");
  first.reset("FOO");
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).counts, {});
});
