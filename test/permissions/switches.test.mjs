// Every switch turns with Space, on every page, as a box on the tool sets' page does. Enter still works.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ends, tick, until as waitUntil } from "../support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { piScreen } from "./support/pi-screen.mjs";
import { mergeSettings, putSandbox, readSettings } from "./support/settings.mjs";
import { SENDS } from "../../src/permissions/delegate/state.ts";

const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");

/** /permissions drawn in the real view. `to` moves the cursor to a row by its words, as the user does. */
async function page({ models = [], answering } = {}) {
  try { initTheme(); } catch { /* already */ }
  const box = await machine();
  await trusting(box);
  putSandbox(box.runtimeDir, { enabled: false, guided: true });
  if (answering) mergeSettings(box.runtimeDir, { delegate: { answering: { ...answering, sends: SENDS } } });
  const backend = { async initialize() {}, updateConfig() {}, async wrapWithSandbox(command) { return command; }, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }), async reset() {} };
  const pi = await startPi(box, { sandbox: { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "/usr/bin" }) } });
  await pi.permissions.sandbox.whenStarted();
  const terminal = piScreen({ rows: 60 });
  const opening = pi.commands.get("permissions").handler("", { ...pi.context, mode: "tui", modelRegistry: { ...pi.context.modelRegistry, getAvailableOfType: async () => models }, ui: { ...pi.context.ui, ...terminal.ui } });
  const shown = () => terminal.shown().map(strip);
  // Waits for what the test needs, not for a fixed time: a full run on a busy machine is slow.
  const until = (check, what) => waitUntil(check, () => `${what}. Shown:\n${shown().join("\n")}`);
  // After each key, the turns of the event loop in which Pi draws; what a key sets going later, the test waits for.
  const go = async (...keys) => {
    for (const key of keys) { terminal.press(key); await tick(); await tick(); }
    return shown();
  };
  await until(() => shown().some((line) => line.includes("→")), "the page did not open");
  const to = async (words) => {
    for (let i = 0; i < 30; i++) { if (shown().some((line) => line.includes("→") && line.includes(words))) return shown(); await go(DOWN); }
    assert.fail(`no row ${words}:\n${shown().join("\n")}`);
  };
  let closed = false;
  void opening.finally(() => { closed = true; });
  // Esc until the page is closed: each one once the screen has changed after the one before.
  const close = async () => {
    for (let i = 0; i < 6 && !closed; i++) { const before = shown().join("\n"); await go(ESC); await waitUntil(() => closed || shown().join("\n") !== before, "Esc changes the screen"); }
    await ends(opening, "the page");
  };
  return { box, go, to, shown, until, close };
}
const says = (screen, words) => screen.some((line) => line.includes(words));

test("Enter still turns a switch", async () => {
  const { box, go, to, shown, until, close } = await page();
  await to("Sandbox");
  await go(ENTER);
  await until(() => says(shown(), "Cache folders"), "the sandbox's page did not open");
  await to("SSH");
  await go(ENTER);
  await until(() => readSettings(box.runtimeDir).sandbox?.sshAgent === true, "the switch was not saved");
  assert.equal(readSettings(box.runtimeDir).sandbox.sshAgent, true);
  await close();
});

test("the sandbox's page: its on and off rows turn with Space; a row that opens a page does not", async () => {
  const { box, go, to, shown, until, close } = await page();
  await to("Sandbox");
  await go(ENTER);
  await until(() => says(shown(), "Cache folders"), "the sandbox's page did not open");
  const caches = await to("Cache folders");
  assert.ok(!says(caches, "space"), caches.join("\n"));
  const ssh = await to("SSH");
  assert.ok(says(ssh, "space turn on or off"), ssh.join("\n"));
  await go(" ");
  await until(() => readSettings(box.runtimeDir).sandbox?.sshAgent === true, "the switch was not saved");
  assert.equal(readSettings(box.runtimeDir).sandbox.sshAgent, true);
  await close();
});

test("Approve for me's page: showing the wait turns with Space", async () => {
  const { box, go, to, shown, until, close } = await page();
  await to("Approve for me");
  await go(ENTER);
  await until(() => says(shown(), "Show"), "Approve for me's page did not open");
  const show = await to("Show");
  assert.ok(says(show, "space turn on or off"), show.join("\n"));
  await go(" ");
  await until(() => readSettings(box.runtimeDir).delegate?.quiet === true, "the switch was not saved");
  assert.equal(readSettings(box.runtimeDir).delegate.quiet, true);
  await close();
});

const A = { provider: "prov", id: "a" };
const B = { provider: "prov", id: "b" };
/** On the row that turns Approve for me on or off, on its page. */
async function onDelegate(options) {
  const opened = await page(options);
  const main = (await opened.to("Approve for me")).join("\n");
  await opened.go(ENTER);
  await opened.until(() => opened.shown().join("\n") !== main && /Approve for me/.test(opened.shown().find((line) => line.includes("→")) ?? "") && says(opened.shown(), "space turn on or off"), "Approve for me's page did not open");
  // The page's own row: it reads "Approve for me" and its value, and the keys say that Space turns it.
  const row = opened.shown().find((line) => line.includes("→"));
  assert.match(row, /Approve for me/, opened.shown().join("\n"));
  assert.ok(says(opened.shown(), "space turn on or off"), opened.shown().join("\n"));
  return opened;
}
const answering = (box) => readSettings(box.runtimeDir).delegate?.answering;

test("Approve for me off, several models: Space asks which model, and turns on nothing; Esc leaves it off", async () => {
  const { box, go, shown, until, close } = await onDelegate({ models: [A, B] });
  await go(" ");
  await until(() => says(shown(), "prov/a") && says(shown(), "prov/b"), "no list of models");
  assert.ok(says(shown(), "prov/a") && says(shown(), "prov/b"), shown().join("\n"));
  assert.equal(answering(box), undefined, "choosing a model is not agreeing");
  await go(ESC);
  await until(() => !says(shown(), "prov/b"), "the list of models did not close");
  assert.equal(answering(box), undefined);
  await close();
});

test("Approve for me off, one model: Space goes to the one question, and only agreeing turns it on", async () => {
  const { box, go, shown, until, close } = await onDelegate({ models: [A] });
  await go(" ");
  await until(() => says(shown(), "prov/a"), "no question");
  assert.ok(says(shown(), "prov/a"), shown().join("\n"));
  assert.equal(answering(box), undefined, "the question comes before anything is saved or sent");
  await go(ENTER);
  await until(() => answering(box) !== undefined, "nothing was saved");
  assert.deepEqual(answering(box), { provider: "prov", model: "a", sends: SENDS });
  await close();
});

test("Approve for me off: Cancel on that question leaves it off", async () => {
  const { box, go, shown, until, close } = await onDelegate({ models: [A] });
  await go(" ");
  await until(() => says(shown(), "prov/a"), "no question");
  await go(DOWN, ENTER);
  await until(() => !says(shown(), "prov/a") || says(shown(), "space turn on or off"), "the question did not close");
  assert.equal(answering(box), undefined);
  await close();
});

test("Approve for me on: Space turns it off at once, with no question; Space again asks, as turning it on does", async () => {
  const { box, go, shown, until, close } = await onDelegate({ models: [A], answering: { provider: "prov", model: "a" } });
  await go(" ");
  await until(() => answering(box) === undefined && says(shown(), "off"), "it was not turned off");
  assert.equal(answering(box), undefined);
  assert.ok(says(shown(), "off"), shown().join("\n"));
  await go(" ");
  await until(() => says(shown(), "prov/a"), "no question");
  assert.equal(answering(box), undefined, "on again only by the question");
  await close();
});

test("with no model to use there is no row to turn", async () => {
  const opened = await page({ models: [] });
  const main = (await opened.to("Approve for me")).join("\n");
  await opened.go(ENTER);
  await opened.until(() => opened.shown().join("\n") !== main, "Approve for me's page did not open");
  await opened.go(" ");
  assert.equal(answering(opened.box), undefined);
  await opened.close();
});
