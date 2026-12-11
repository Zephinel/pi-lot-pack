// No raw system message reaches the screen: `31bd8bc5` closed this for saves, and left an export, the status page's log
// line, a sandbox that did not start, reading a tool's code and Approve for me's reason (each said the system's words once). A
// message from a model's service or the sandbox package says something the user can act on, and stays.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { reasonOf } from "../../src/permissions/delegate/judge.ts";
import { fromSystem } from "../../src/permissions/system-error.ts";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { initTheme } from "@earendil-works/pi-coding-agent";

import { statusText, text } from "../../extensions/permissions/copy.ts";
import { LOOK_ENDED } from "../../extensions/permissions/delegate-copy.ts";
import { createInvestigations } from "../../extensions/permissions/investigate.ts";
import { showLook } from "../../extensions/permissions/pages/look-view.ts";
import { machine, startPi } from "./support/fake-pi.mjs";

const RAW = /E[A-Z]{3,}|no such file|illegal operation|\bopen '|\bwrite '/;
const systemError = (code, message) => Object.assign(new Error(`${code}: ${message}`), { code });

const roundOf = (...looks) => ({ looks: () => looks, watch: () => () => undefined });
test("a system error is known by its code, or by its text where something wrapped it", () => {
  assert.equal(fromSystem(systemError("ENOENT", "no such file or directory, open '/x'")), true);
  assert.equal(fromSystem(new Error("sandbox: EISDIR: illegal operation on a directory, read")), true);
  assert.equal(fromSystem(new Error("429 rate limit exceeded")), false);
  assert.equal(fromSystem(new Error("ripgrep (rg) not found")), false);
  assert.equal(fromSystem("EPERM: operation not permitted"), true);
  assert.equal(fromSystem(Object.assign(new Error("spawn rg ENOENT"), { code: "ENOENT" })), true);
  assert.equal(fromSystem(new Error("fetch failed: ECONNREFUSED")), false);
  assert.equal(fromSystem(new Error("ERROR: rate limit exceeded")), false);
});

test("Approve for me's reason leaves out a system error, and keeps what a service said", () => {
  assert.equal(reasonOf(systemError("ENOENT", "no such file or directory, open '/x/auth.json'")), undefined);
  assert.equal(reasonOf(new Error("429 rate limit exceeded")), "429 rate limit exceeded");
});

test("an export that fails says what to do, without the system's text", async () => {
  const box = await machine();
  const pi = await startPi(box, {});
  for (const target of [join(box.root, "no", "such", "folder", "rules.json"), join(box.project, "README.md", "rules.json")]) {
    pi.ui.notices.length = 0;
    await pi.command(`export ${target}`);
    const said = pi.ui.notices.map((notice) => notice.message).join("\n");
    assert.match(said, /could not be written/);
    assert.doesNotMatch(said.replaceAll(target, ""), RAW);
  }
});

test("the status page's log line has no system text and counts one entry as one", async () => {
  const box = await machine();
  const pi = await startPi(box, {});
  const said = statusText(pi.permissions.rules.current(), { written: 0, lost: 1, lastError: "EACCES: permission denied, open '/x/log.jsonl'" });
  assert.match(said, /1 log entry could not be written/);
  // Folder lines hold a random temporary name, which can look like an error code.
  assert.doesNotMatch(said.replace(/^ +\/.*$/gm, ""), RAW);
  assert.equal(text.page.logLost(1), "1 log entry could not be written. This does not change what is allowed or blocked.");
  assert.equal(text.page.logLost(2), "2 log entries could not be written. This does not change what is allowed or blocked.");
});

test("reading a tool's code: a system error that comes back through the session is told in words, a service's stays", async () => {
  const box = await machine();
  const faux = fauxProvider({ provider: "faux", models: [{ id: "test", reasoning: true }] });
  const registry = { stream: (...args) => faux.provider.stream(...args), streamSimple: (...args) => faux.provider.streamSimple(...args) };
  for (const [index, [message, said]] of [["ENOENT: no such file or directory, open '/x/source.ts'", "a file could not be read or written"], ["429 rate limit exceeded", "429 rate limit exceeded"]].entries()) {
    const notices = [];
    const look = createInvestigations({ file: join(box.root, `looks-${index}.json`), kept: () => false, onChange: (value) => { if (value) notices.push(value); } });
    faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: message })]);
    look.start({ tool: "frob", identity: { source: "t", schema: "x", params: [] }, description: "A tool", parameters: { type: "object", properties: {} }, roots: [box.project], model: faux.getModel("test"), thinking: "off", registry, modelRegistry: registry });
    const transcript = look.transcript("frob");
    await look.settled();
    assert.ok(transcript.ended.includes(said), transcript.ended);
    assert.doesNotMatch(transcript.ended, RAW);
    await look.shutdown();
  }
});

test("what a look stored is told in words, also when the page reads it back", () => {
  const { why, failedHere } = text.investigation;
  assert.equal(failedHere("t", why("ENOENT: no such file or directory, open '/x'")), "Could not read the code of t because a file could not be read or written.");
  assert.equal(failedHere("t", why("429 rate limit exceeded")), "Could not read the code of t (429 rate limit exceeded).");
  assert.equal(failedHere("t", why("Connection error.")), "Could not read the code of t (Connection error).");
  assert.equal(failedHere("t", why("same-files")), "Could not read the code of t because the model read the same files again and again.");
  assert.equal(failedHere("t", why(undefined)), "Could not read the code of t because the model gave no result.");
  assert.equal(text.status.sandboxOff(), "sandbox not running");
});

// "Could not read its code: it gave no result" joined two statements with a colon, and its "it" read as the tool.
test("every way a look can fail ends one sentence: a stored reason after because, a service's words in parentheses", () => {
  const { why, failedHere, failedOn, failed } = text.investigation;
  const said = ["429: server_error / Upstream request failed", "Connection error.", "offline", "Unauthorized!", "失败。"];
  for (const reason of [...Object.keys(LOOK_ENDED), undefined, ...said]) {
    for (const sentence of [failedHere("t", why(reason)), failedOn("t", "2026-11-07T02:51:00Z", why(reason)), failed("t", why(reason))]) {
      assert.match(sentence, / because [^()]+\.| \([^()]+\)\./, sentence);
      assert.doesNotMatch(sentence, /\bit\b|\.\.|[.。]\)|: (?!server_error)/, sentence);
    }
  }
});

// The type does the work: a view takes `Told`, so a plain string does not compile. A cast is the one way around it.
test("nothing makes a reason for the screen except the two functions that are for it", () => {
  const root = join(import.meta.dirname, "../..");
  const sources = ["extensions/permissions", "extensions/shared", "src/permissions"].flatMap((folder) => readdirSync(join(root, folder), { recursive: true }).filter((file) => String(file).endsWith(".ts")).map((file) => join(folder, String(file))));
  const cast = sources.filter((file) => file !== "src/permissions/system-error.ts" && /\bas (unknown as )?Told\b/.test(readFileSync(join(root, file), "utf8")));
  assert.deepEqual(cast, []);
});

test("the live view of a look shows how it failed in the same words, and what the model read as it was", async () => {
  try { initTheme(); } catch { /* set already */ }
  const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b_[^\x07]*\x07/g, "");
  const box = await machine();
  const faux = fauxProvider({ provider: "faux", models: [{ id: "test", reasoning: true }] });
  const registry = { stream: (...args) => faux.provider.stream(...args), streamSimple: (...args) => faux.provider.streamSimple(...args) };
  for (const [message, raw] of [["ENOENT: no such file or directory, open '/x/source.ts'", true], ["429 rate limit exceeded", false]]) {
    const look = createInvestigations({ file: join(box.root, `live-${raw}.json`), kept: () => false, onChange: () => undefined });
    faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: message })]);
    look.start({ tool: "frob", identity: { source: "t", schema: "x", params: [] }, description: "A tool", parameters: { type: "object", properties: {} }, roots: [box.project], model: faux.getModel("test"), thinking: "off", registry, modelRegistry: registry });
    const transcript = look.transcript("frob");
    await look.settled();
    let view;
    const closed = showLook({ custom: (factory) => new Promise((resolve) => { view = factory({ requestRender() {}, terminal: { rows: 50 } }, { fg: (_color, value) => value, bold: (value) => value }, {}, resolve); }) }, roundOf(transcript));
    const screen = view.render(160).map(strip).join("\n");
    if (raw) assert.doesNotMatch(screen, RAW); else assert.match(screen, /429 rate limit exceeded/);
    view.handleInput("\x1b");
    await closed;
    await look.shutdown();
  }
});
