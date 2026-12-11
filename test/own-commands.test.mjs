// Every slash command of the pack is registered through extensions/shared/command.ts, which says on Pi's event bus, as
// the extension's own event `<extension>:dialog`, that what the command draws is its own: Pi runs a command also while
// the model works, and a notifier would tell its page as a question.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { registerCommand } from "../extensions/shared/command.ts";
import { ownDialogs } from "../extensions/shared/own-dialogs.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const SHARED = "extensions/shared/command.ts";

/** The extensions' source files, without their tests. */
function sources(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "test" || entry.name === "node_modules" ? [] : sources(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

test("no command is registered with Pi but through the shared registration", () => {
  const files = sources(join(root, "extensions"));
  assert.ok(files.length > 20, "the extensions were read");
  const direct = files
    .filter((file) => relative(root, file) !== SHARED)
    .filter((file) => /\.registerCommand\s*(\?\.)?\s*\(/.test(readFileSync(file, "utf8")))
    .map((file) => relative(root, file));
  assert.deepEqual(direct, []);
});

/** Pi's command context as far as a command draws: each dialog resolves at once, or fails when `fails`. */
function piContext(drawn, fails = false) {
  const ui = Object.fromEntries(["custom", "select", "input", "confirm", "editor"].map((name) => [name, async (...args) => { drawn.push([name]); if (fails) throw new Error("no"); return args[0]; }]));
  ui.notify = (message) => drawn.push(["notify", message]);
  return { cwd: "/work", get ui() { return ui; } };
}

function registered(pi, handler) {
  let options;
  registerCommand({ ...pi, registerCommand: (_name, given) => { options = given; } }, "demo", "demo-page", { description: "d", handler });
  return options;
}

test("a command's dialog is its own from when it is drawn to the command's end, also when it fails", async () => {
  const emitted = [];
  const pi = { events: { emit: (channel, payload) => emitted.push([channel, payload.open]) } };
  const options = registered(pi, async (_args, ctx) => {
    emitted.push(["ran", ctx.cwd]);
    assert.equal(await ctx.ui.select("Pick", ["a"]), "Pick");
    await ctx.ui.confirm("Sure?");
    throw new Error("no");
  });
  assert.equal(options.description, "d");
  await assert.rejects(options.handler("", piContext(emitted)), /no/);
  assert.deepEqual(emitted, [["ran", "/work"], ["demo:dialog", true], ["select"], ["confirm"], ["demo:dialog", false]]);
});

test("a command that draws no dialog says nothing: a question asked meanwhile is still told", async () => {
  const emitted = [];
  const pi = { events: { emit: (channel, payload) => emitted.push([channel, payload.open]) } };
  await registered(pi, async (_args, ctx) => { ctx.ui.notify("Opened the page"); }).handler("", piContext(emitted));
  assert.deepEqual(emitted, [["notify", "Opened the page"]]);
  // A dialog that fails to draw was still drawn: it is said over at the end.
  emitted.length = 0;
  await registered(pi, async (_args, ctx) => { await ctx.ui.custom(() => undefined).catch(() => undefined); }).handler("", piContext(emitted, true));
  assert.deepEqual(emitted, [["demo:dialog", true], ["custom"], ["demo:dialog", false]]);
});

test("a context a command kept draws no dialog of its own once the command ended: a later question is told", async () => {
  const emitted = [];
  const pi = { events: { emit: (channel, payload) => emitted.push([channel, payload.open]) } };
  let kept;
  await registered(pi, async (_args, ctx) => { kept = ctx; }).handler("", piContext(emitted));
  await kept.ui.select("Allow example.com?", ["Allow", "Deny"]);
  assert.deepEqual(emitted, [["select"]]);
  // One drawn while the command ran is said over at its end, and nothing after.
  emitted.length = 0;
  await registered(pi, async (_args, ctx) => { kept = ctx; await ctx.ui.input("Name"); }).handler("", piContext(emitted));
  await kept.ui.confirm("Sure?");
  assert.deepEqual(emitted, [["demo:dialog", true], ["input"], ["demo:dialog", false], ["confirm"]]);
});

test("without Pi's event bus a command still runs and draws", async () => {
  const drawn = [];
  await registered({}, async (_args, ctx) => { await ctx.ui.input("Name"); }).handler("", piContext(drawn));
  assert.deepEqual(drawn, [["input"]]);
});

test("nested ownDialogs for the same source emits one open/close pair and re-wraps after end", async () => {
  const emitted = [];
  const pi = { events: { emit: (channel, payload) => emitted.push([channel, payload.open]) } };
  const outer = ownDialogs(pi, piContext(emitted), "demo");
  const inner = ownDialogs(pi, outer.context, "demo");
  assert.equal(inner.context, outer.context);
  await inner.context.ui.select("Pick", ["a"]);
  inner.end();
  outer.end();
  assert.deepEqual(emitted, [["demo:dialog", true], ["select"], ["demo:dialog", false]]);
  emitted.length = 0;
  const again = ownDialogs(pi, outer.context, "demo");
  assert.notEqual(again.context, outer.context);
  await again.context.ui.confirm("Again?");
  again.end();
  assert.deepEqual(emitted, [["demo:dialog", true], ["confirm"], ["demo:dialog", false]]);
});
