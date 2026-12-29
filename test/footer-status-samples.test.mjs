// Extensions whose status shows only now and then tell a footer in advance, on Pi's event bus, so that it can be placed
// before it shows. Each is loaded here alone, with no footer and no other extension: it knows the names of two bus
// messages, and nothing of who listens. The footer in turn knows none of their keys.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { clean } from "../extensions/super-footer/text.ts";
import { readsSource } from "./support/mutation.mjs";
import { temporarySync } from "./support/temporary.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

/** One extension as Pi loads it, alone: what it sends at load, and what it answers a footer's hello with. */
async function alone(name) {
  const { default: extension } = await import(join(root, "extensions", name, "index.ts"));
  const listeners = new Map();
  const sent = [];
  const nothing = () => undefined;
  extension({
    on: nothing, registerCommand: nothing, registerTool: nothing, registerFlag: nothing, registerShortcut: nothing, getFlag: nothing, getAllTools: () => [], getActiveTools: () => [], setActiveTools: nothing,
    events: {
      on: (channel, listener) => { listeners.set(channel, [...(listeners.get(channel) ?? []), listener]); return nothing; },
      emit: (channel, data) => { if (channel.startsWith("super-footer:")) sent.push([channel, data]); },
    },
  }, { runtimeDir: temporarySync(`samples-${name}-`) });
  const atLoad = [...sent];
  sent.length = 0;
  for (const listener of listeners.get("super-footer:hello") ?? []) listener({ v: 1 });
  return { atLoad, answered: sent };
}

const EXPECTED = {
  toolsets: { toolset: "tool set: read-only" },
  permissions: {
    "permissions-delegate": "approve for me on",
    "permissions-problems": "a choice was not saved",
    "permissions-reading": "reading web_search's code",
    "permissions-sandbox": "sandbox on",
  },
  sync: { sync: "sync: files changed (/reload)", "sync-sessions": "sync: session not synced yet" },
};

for (const [name, samples] of Object.entries(EXPECTED)) {
  test(`${name}, loaded alone, answers a footer's hello with the statuses it shows now and then, and sends nothing before`, async () => {
    const { atLoad, answered } = await alone(name);
    assert.deepEqual(atLoad, []);
    assert.deepEqual(answered, Object.entries(samples).map(([key, sample]) => ["super-footer:status", { v: 1, key, sample }]));
    for (const sample of Object.values(samples)) assert.equal(clean(sample), sample, "one plain line");
  });
}

test("the footer's code names no status that another extension of the pack announces", { skip: readsSource }, () => {
  const folder = join(root, "extensions/super-footer");
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => /\.(ts|js|html|css)$/.test(file) && !file.startsWith("test/"));
  assert.ok(files.includes("index.ts") && files.includes(join("web", "page", "page.js")));
  for (const key of Object.values(EXPECTED).flatMap((samples) => Object.keys(samples))) {
    // `sync` is also the name of the public messages the footer listens to: only the key as a value counts.
    const named = new RegExp(`["'\`](?:status\\.)?${key}["'\`]`);
    for (const file of files) assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), named, `${file} names ${key}`);
  }
});
