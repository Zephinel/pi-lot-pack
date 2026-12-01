// A stop that comes while a dialog is being prepared: reading a script for the question, waiting in line. An abort event
// fires once, so a dialog that listens after it has fired would wait for an answer nobody is asked for. Pi's
// own dialogs look first; ours go through one function that does.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { atOnce } from "../support/time.mjs";

import { showPrompt } from "../../extensions/shared/prompt-view.ts";
import { showList } from "../../extensions/shared/list-view.ts";
import { input, select } from "../../extensions/shared/screen-view.ts";
import { onStop } from "../../extensions/shared/stop.ts";

const theme = { fg: (_color, value) => value, bold: (value) => value };
const tui = { requestRender() {}, terminal: { rows: 30 } };
const custom = (factory) => new Promise((resolve) => { factory(tui, theme, undefined, resolve); });
const stoppedAlready = () => AbortSignal.abort();
/** The timers are the test's, and none is moved: a dialog that closes only later, by a timer, stays open here. */
const noTime = (t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
const within = (promise) => atOnce(promise, "the dialog closing");

const request = { title: "Run a command", summary: "npm test", why: "No rule covers this command.", cwd: "/work", options: [{ choice: "once", label: "Yes" }, { choice: "deny", label: "No" }] };

test("the question is cancelled when the stop came before it was drawn", async (t) => {
  noTime(t);
  assert.equal(await within(showPrompt({ custom }, request, stoppedAlready())), "cancel");
});

test("a list closes when the stop came before it was drawn", async (t) => {
  noTime(t);
  assert.equal(await within(showList({ custom }, "A list", ["one", "two"], ["Back"], { signal: stoppedAlready() })), undefined);
});

test("Pi's text box and list in the one view close when the stop came before they were drawn", async (t) => {
  noTime(t);
  assert.equal(await within(custom(input("Why?", undefined, stoppedAlready()))), undefined);
  assert.equal(await within(custom(select("Which?", ["a", "b"], stoppedAlready()))), undefined);
});

test("a stop after the dialog opened still closes it, and once", async (t) => {
  noTime(t);
  const controller = new AbortController();
  const asked = showPrompt({ custom }, request, controller.signal);
  controller.abort();
  assert.equal(await within(asked), "cancel");
  let told = 0;
  const later = new AbortController();
  const off = onStop(later.signal, () => { told++; });
  off();
  later.abort();
  assert.equal(told, 0);
});

test("a stop that already came is told before the listening is set up, not a turn later", () => {
  let told = 0;
  onStop(stoppedAlready(), () => { told++; });
  assert.equal(told, 1, "told by the time onStop returns");
});

test("nothing listens for a stop except through the function that looks first", () => {
  const extensions = join(import.meta.dirname, "../../extensions");
  const files = readdirSync(extensions, { recursive: true }).map(String).filter((file) => file.endsWith(".ts") && !file.split("/").includes("test") && file !== "shared/stop.ts");
  const direct = files.filter((file) => /addEventListener\(\s*"abort"/.test(readFileSync(join(extensions, file), "utf8")));
  assert.deepEqual(direct, []);
});
