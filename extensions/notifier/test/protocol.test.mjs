// What the notifier hears: Pi's own events, and the protocol other extensions use (protocol.ts), down to the bell it
// rings; what a declaration keeps in the settings; and the sounds a user imports.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { until } from "../../../test/support/time.mjs";

const home = temporarySync("notifier-protocol-");
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
const folder = join(home, "agent/pi-lot-pack");
const file = join(folder, "notifier.json");
mkdirSync(folder, { recursive: true });

const { default: notifier } = await import("../index.ts");
const { default: permissions } = await import("../../permissions/index.ts");
const { plain } = await import("../protocol.ts");
const { words } = await import("../copy.ts");
const { RATE, isNotifierWav, loudness, readWav, wav } = await import("../wave.ts");
const { importedFolder, importedPath, listImported, nameFromFile, prepareImport, saveImported } = await import("../imported.ts");
const { pathFromInput } = await import("../../shared/paths.ts");
const { channelOn, forgetImportedTone, loadConfigOrDefault, setEventTone, toneOf } = await import("../notifier-config.ts");

const settings = () => JSON.parse(readFileSync(file, "utf8"));

/** Pi as the notifier sees it: its events, and the bus other extensions share. */
function fakePi(commands = []) {
  const on = new Map();
  const bus = new Map();
  const emitted = [];
  const pi = {
    on: (event, handler) => on.set(event, handler),
    registerCommand: () => undefined,
    getCommands: () => commands,
    events: {
      on: (channel, handler) => { if (!bus.has(channel)) bus.set(channel, []); bus.get(channel).push(handler); },
      emit: (channel, payload) => { emitted.push({ channel, payload }); for (const handler of bus.get(channel) ?? []) handler(payload); },
    },
  };
  return { pi, on, emitted, fire: (event, payload, ctx) => on.get(event)?.(payload, ctx), send: (channel, payload) => pi.events.emit(channel, payload) };
}

/** A command of an extension whose entry file is `path`, as Pi lists it. */
const commandOf = (path) => ({ name: "x", source: "extension", sourceInfo: { path, source: "local", origin: "top-level" } });
const PACK = ["permissions", "super-footer", "copy-shortcut", "sync", "toolsets"].map((name) => commandOf(fileURLToPath(new URL(`../../${name}/index.ts`, import.meta.url))));
const [PERMISSIONS] = PACK;

/** The bells rung while `work` runs: an event with only its bell on rings one, at once. */
function bells(work) {
  const write = process.stdout.write;
  let rung = 0;
  process.stdout.write = function (chunk, ...rest) { if (chunk === "\u0007") { rung++; return true; } return write.call(this, chunk, ...rest); };
  try { work(); } finally { process.stdout.write = write; }
  return rung;
}

/**
 * The notifier loaded on a fresh Pi with these settings, every channel but the bell off; the standard events ring it
 * too. No desktop notification can be sent and a sound plays nowhere, also where an event's defaults turn them on.
 * Its session has a UI unless `hasUI` says otherwise.
 */
function loaded(config = {}, { hasUI = true, commands = PACK } = {}) {
  writeFileSync(file, JSON.stringify({ sound: false, notification: false, bell: true, notificationSystem: "none", soundCommand: "/usr/bin/true", ...config, events: { permission: { bell: true }, subagent_complete: { bell: true }, ...config.events } }));
  const pi = fakePi(commands);
  notifier(pi.pi);
  pi.fire("session_start", { reason: "startup" }, { hasUI, isIdle: () => true });
  return pi;
}

const running = { isIdle: () => false };
const idle = { isIdle: () => true };
const answer = (stopReason, extra = {}) => ({ messages: [{ role: "user", content: "hi" }, { role: "assistant", stopReason, ...extra }] });

test("every Pi event the notifier listens to is one Pi has", () => {
  const types = fileURLToPath(new URL("../../../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts", import.meta.url));
  const piHas = new Set([...readFileSync(types, "utf8").matchAll(/\bon\(event: "([a-z_]+)"/g)].map((match) => match[1]));
  assert.ok(piHas.has("agent_end") && piHas.size > 20, "Pi's list of events was read");
  const { on } = loaded();
  assert.deepEqual([...on.keys()].filter((event) => !piHas.has(event)), []);
  assert.ok(on.has("ui_prompt_start"));
});

// A subagent run in the background is a session of its own, with the user's extensions and no UI: each one that ended
// sounded as if Pi had finished (user, three subagents and as many sounds).
test("a session without a UI sends nothing: not Pi's events, not an extension's, not an adapter's; one with a UI again does", () => {
  const rings = { events: Object.fromEntries(["complete", "error", "question", "permission", "subagent_complete"].map((event) => [event, { bell: true }])) };
  const unseen = () => loaded(rings, { hasUI: false });
  const all = (pi) => {
    pi.fire("agent_start", {}); pi.fire("agent_end", answer("stop")); pi.fire("agent_settled", { aborted: false });
    pi.fire("agent_start", {}); pi.fire("agent_end", answer("error", { errorMessage: "overloaded" })); pi.fire("agent_settled", { aborted: false });
    pi.fire("ui_prompt_start", {}, running);
    pi.send("notifier:notify", { v: 1, event: "subagent_complete", title: "t", message: "m" });
    pi.send("permissions:question", { v: 1, kind: "tool", tool: "write" });
  };
  assert.equal(bells(() => all(loaded(rings))), 5, "the same with a UI rings each");
  assert.equal(bells(() => all(unseen())), 0);
  // A new session in the same Pi (/new, /resume) says again whether it has one.
  const pi = unseen();
  pi.fire("session_start", { reason: "new" }, { hasUI: true, isIdle: () => true });
  assert.equal(bells(() => all(pi)), 5);
  pi.fire("session_start", { reason: "new" }, { hasUI: false, isIdle: () => true });
  assert.equal(bells(() => all(pi)), 0);
  // Only a session Pi says has a UI is seen.
  pi.fire("session_start", { reason: "new" }, { isIdle: () => true });
  assert.equal(bells(() => all(pi)), 0, "not said");
});

test("a run that is over tells done, an error tells the error, and Escape tells nothing; an error Pi retries is not told", () => {
  const only = (event) => loaded({ bell: false, events: { [event]: { bell: true } } });
  /** Pi's run: each try ends (`agent_end`), then the run is over (`agent_settled`). */
  const run = (event, ...tries) => bells(() => {
    const pi = only(event);
    for (const ending of tries) { pi.fire("agent_start", {}); pi.fire("agent_end", ending); }
    pi.fire("agent_settled", { aborted: false });
  });
  assert.equal(run("complete", answer("stop")), 1);
  assert.equal(run("complete", answer("error", { errorMessage: "overloaded" })), 0);
  assert.equal(run("error", answer("error", { errorMessage: "overloaded" })), 1);
  assert.equal(run("error", answer("stop")), 0);
  for (const event of ["complete", "error"]) assert.equal(run(event, answer("aborted")), 0, event);
  // Pi retried the error and the next try answered: done, and no error.
  assert.equal(run("error", answer("error", { errorMessage: "overloaded" }), answer("stop")), 0);
  assert.equal(run("complete", answer("error", { errorMessage: "overloaded" }), answer("stop")), 1);
  // A try's end alone tells nothing: Pi may retry it.
  assert.equal(bells(() => only("error").fire("agent_end", answer("error", { errorMessage: "overloaded" }))), 0);
  // Escape while Pi waited to retry: the run says it was stopped.
  assert.equal(bells(() => { const pi = only("error"); pi.fire("agent_end", answer("error")); pi.fire("agent_settled", { aborted: true }); }), 0);
  // A run with no answer at all (Pi gives the messages and nothing else) is done.
  assert.equal(bells(() => { const pi = only("complete"); pi.fire("agent_end", {}); pi.fire("agent_settled", { aborted: false }); }), 1);
});

test("a dialog while the model runs is a question, unless an extension said it is its own until it said it is over", () => {
  const pi = loaded({ bell: false, events: { question: { bell: true } } });
  const asked = () => bells(() => pi.fire("ui_prompt_start", { type: "ui_prompt_start", kind: "select", title: "Which branch?" }, running));
  assert.equal(asked(), 1);
  assert.equal(bells(() => pi.fire("ui_prompt_start", { kind: "custom" }, idle)), 0, "a page the user opened");
  pi.send("notifier:dialog", { v: 1, open: true });
  pi.send("notifier:dialog", { v: 1, open: true });
  assert.equal(asked(), 0);
  pi.send("notifier:dialog", { v: 1, open: false });
  assert.equal(asked(), 0, "one of two is still open");
  pi.send("notifier:dialog", { v: 1, open: false });
  assert.equal(asked(), 1);
  pi.send("notifier:dialog", { v: 1, open: false });
  pi.send("notifier:dialog", { v: 1, open: true });
  assert.equal(asked(), 0, "a close too many does not leave a claim behind");
  pi.fire("agent_end", answer("stop"));
  assert.equal(asked(), 1, "the end of the run closes what was left open");
  pi.send("notifier:dialog", { v: 2, open: true });
  pi.send("notifier:dialog", { v: 1, open: "yes" });
  assert.equal(asked(), 1, "not version 1: ignored");
});

test("the question's title is not sent: an extension may put a command with a key in it", () => {
  const out = join(home, "question.out");
  const hook = join(home, "hook.sh");
  writeFileSync(hook, `#!/bin/sh\nprintf '%s|%s' "$1" "$2" > ${JSON.stringify(out)}\n`, { mode: 0o755 });
  const pi = loaded({ bell: false, command: { enabled: true, path: hook, args: ["{title}", "{message}"] }, events: { question: { command: true, message: "{message}" } } });
  pi.fire("ui_prompt_start", { kind: "select", title: "Allow curl -H 'Authorization: Bearer sk-secret-1234' example.com?" }, running);
  return until(() => (existsSync(out) ? readFileSync(out, "utf8") || undefined : undefined), "the hook wrote").then((text) => assert.equal(text, `Question|${words.fallback.question}`));
});

test("an error's own text is not sent: a provider's error can hold a key", async () => {
  const out = join(home, "error.out");
  const hook = join(home, "error-hook.sh");
  writeFileSync(hook, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(out)}\n`, { mode: 0o755 });
  const pi = loaded({ bell: false, command: { enabled: true, path: hook, args: ["{message}|{error}"] }, events: { error: { command: true } } });
  pi.fire("agent_end", answer("error", { errorMessage: "Invalid URL: example.openai.azure.com/?api-key=sk-secret-1234" }));
  pi.fire("agent_settled", { aborted: false });
  const text = await until(() => (existsSync(out) ? readFileSync(out, "utf8") || undefined : undefined), "the hook wrote");
  // In the command's arguments, {message} is the message as sent: its template filled.
  assert.match(text, /^Pi stopped because of an error · \d{4}-\d{2}-\d{2}T[^|]*\|$/);
});

test("an extension sends a standard event without declaring it; a custom event only once declared, in its own name", () => {
  const pi = loaded();
  const notify = (event) => bells(() => pi.send("notifier:notify", { v: 1, event, message: "npm test" }));
  assert.equal(notify("permission"), 1);
  assert.equal(notify("subagent_complete"), 1);
  assert.equal(notify("todo.all-done"), 0, "not declared");
  assert.equal(notify("complete"), 0, "Pi's own events are not sent by extensions");
  pi.send("notifier:declare", { v: 1, source: "todo", events: [{ id: "todo.all-done", name: "All tasks done", when: "every task is done" }, { id: "other.thing", name: "X", when: "x" }, { id: "todo.nameless" }] });
  assert.equal(notify("todo.all-done"), 1);
  assert.equal(notify("other.thing"), 0, "another extension's prefix is dropped");
  assert.equal(notify("todo.nameless"), 0, "a custom event needs a name and a when");
  assert.equal(bells(() => pi.send("notifier:notify", { v: 2, event: "permission" })), 0, "not version 1");
});

test("one extension declares at most 16 custom events; declaring one again does not count twice", () => {
  const pi = loaded();
  const events = Array.from({ length: 17 }, (_, n) => ({ id: `many.e${n}`, name: `E${n}`, when: `e${n} happens` }));
  pi.send("notifier:declare", { v: 1, source: "many", events: events.slice(0, 16) });
  pi.send("notifier:declare", { v: 1, source: "many", events: events.slice(0, 16) });
  pi.send("notifier:declare", { v: 1, source: "many", events });
  assert.equal(bells(() => pi.send("notifier:notify", { v: 1, event: "many.e15" })), 1);
  assert.equal(bells(() => pi.send("notifier:notify", { v: 1, event: "many.e16" })), 0);
});

test("each event an extension sends is heard, the same one again too", () => {
  const pi = loaded();
  assert.equal(bells(() => {
    pi.send("notifier:notify", { v: 1, event: "permission" });
    pi.send("notifier:notify", { v: 1, event: "permission" });
    pi.send("notifier:notify", { v: 1, event: "subagent_complete" });
  }), 3);
});

test("with the debug log on, what an extension sent that is ignored or dropped is not written down", () => {
  const log = join(folder, "notifier.debug.log");
  rmSync(log, { force: true });
  const pi = loaded({ debug: true });
  pi.send("notifier:notify", { v: 2, event: "permission", message: "curl -H 'Authorization: Bearer sk-secret-1'" });
  pi.send("notifier:notify", { v: 1, event: "todo.never-declared", message: "sk-secret-2" });
  pi.send("notifier:declare", { v: 7, source: "todo", events: [{ id: "sk-secret-3" }] });
  pi.send("notifier:declare", { v: 1, source: "todo", events: [{ id: "sk-secret-4" }, { id: { key: "sk-secret-5" } }] });
  // A custom event with a right id, left out for what else it lacks or for one too many, is named by its place too.
  pi.send("notifier:declare", { v: 1, source: "todo", events: [{ id: "todo.sk-secret-6", name: "No when" }] });
  pi.send("notifier:declare", { v: 1, source: "many", events: Array.from({ length: 17 }, (_, n) => ({ id: n === 16 ? "many.sk-secret-7" : `many.e${n}`, name: `E${n}`, when: `e${n}` })) });
  const text = readFileSync(log, "utf8");
  assert.match(text, /notification ignored/);
  assert.match(text, /declaration ignored/);
  assert.match(text, /events\[0\]: not a standard event/);
  assert.match(text, /events\[1\]: not a standard event/);
  assert.match(text, /events\[0\]: needs \\"name\\" and \\"when\\"/);
  assert.match(text, /events\[16\]: this extension already has 16 custom events/);
  assert.doesNotMatch(text, /sk-secret/);
});

test("a declared event keeps its name, and is given the first sound no event plays, which stays", () => {
  const pi = loaded({ events: { complete: { tone: "bloom" } } });
  pi.send("notifier:declare", { v: 1, source: "todo", events: [{ id: "todo.done", name: "Tasks done", when: "the tasks are done" }, { id: "todo.added", name: "Task added", when: "a task is added" }] });
  // kalimba is free now (complete plays bloom), and taken by the first; the second takes the next free one.
  assert.deepEqual(settings().events["todo.done"], { name: "Tasks done", when: "the tasks are done", tone: "kalimba" });
  assert.equal(settings().events["todo.added"].tone, "coin");
  const again = fakePi();
  notifier(again.pi);
  again.send("notifier:declare", { v: 1, source: "todo", events: [{ id: "todo.done", name: "All done", when: "the tasks are done" }] });
  assert.deepEqual(settings().events["todo.done"], { name: "All done", when: "the tasks are done", tone: "kalimba" }, "a new name is kept; the sound stays");
  assert.equal(settings().events.complete.tone, "bloom");
});

test("what an extension sends is one line of plain text, cut to its length", () => {
  assert.equal(plain("a\nb\u0007c‮d  e", 200), "a b c d e");
  assert.equal(plain("x".repeat(300), 200).length, 200);
  assert.equal(plain(42, 10), "");
});

test("the permissions extension knows no notifier: it says nothing on the notifier's channels; the notifier says hello at each session start", () => {
  const pi = fakePi();
  // The permissions extension wants much of Pi; what this test does not look at does nothing.
  permissions(new Proxy(pi.pi, { get: (target, key) => (key in target ? target[key] : () => undefined) }));
  assert.deepEqual(pi.emitted.filter((one) => one.channel.startsWith("notifier:")), []);
  notifier(pi.pi);
  pi.fire("session_start", { reason: "startup" }, idle);
  assert.ok(pi.emitted.some((one) => one.channel === "notifier:hello"));
});

// Adapters.

const userAdapters = join(home, "agent/pi-lot-pack/notifier-adapters");

/** The notifier loaded with these adapters of the user's (file name to what it holds); each message its command is given, in order. */
function withAdapters(files, config = {}, commands = undefined) {
  rmSync(userAdapters, { recursive: true, force: true });
  mkdirSync(userAdapters, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(userAdapters, name), typeof text === "string" ? text : JSON.stringify(text));
  const out = join(home, `adapter-${Math.random().toString(36).slice(2)}.out`);
  const hook = join(home, "adapter-hook.sh");
  writeFileSync(hook, "#!/bin/sh\nprintf '%s|%s\\n' \"$1\" \"$2\" >> \"$3\"\n", { mode: 0o755 });
  const pi = loaded({ command: { enabled: true, path: hook, args: ["{title}", "{message}", out] }, ...config }, commands ? { commands } : {});
  const told = (count) => until(() => {
    const lines = existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean) : [];
    return lines.length >= count ? lines : undefined;
  }, `${count} told`);
  return { pi, told };
}
test.afterEach(() => rmSync(userAdapters, { recursive: true, force: true }));

const told = (event) => ({ [event]: { command: true, message: "{message}" } });

test("through the adapter it brings, a question of the permissions extension is a permission notification that names the program, the tool or the site, nothing more", async () => {
  const { pi, told: lines } = withAdapters({}, { events: told("permission") });
  pi.send("permissions:question", { v: 1, kind: "command", program: "npm", command: "npm publish --otp sk-secret-1" });
  pi.send("permissions:question", { v: 1, kind: "command", program: "" });
  pi.send("permissions:question", { v: 1, kind: "tool", tool: "write" });
  pi.send("permissions:question", { v: 1, kind: "site", host: "example.org" });
  pi.send("permissions:question", { v: 1, kind: "other" });
  // Each notification runs the command on its own, so they may end in any order.
  assert.deepEqual((await lines(4)).sort(), [
    "Permission question|Pi wants to run npm",
    "Permission question|Pi wants to run a command",
    "Permission question|Pi wants to use the tool write",
    "Permission question|Pi wants to reach example.org from the sandbox",
  ].sort());
});

test("an entry the declaration drops does not listen: it takes no event from the entries after it, and the log says why", async () => {
  const log = join(folder, "notifier.debug.log");
  rmSync(log, { force: true });
  const { pi, told: lines } = withAdapters({
    "tool.json": { v: 1, source: "tool", events: [
      { id: "tool.nameless", on: "tool:asked", message: "nameless" },
      { id: "other.thing", on: "tool:asked", message: "not its own" },
      { id: "permission", on: "tool:asked", message: "asked {what}" },
    ] },
  }, { debug: true, events: told("permission") });
  // Another extension's custom event, declared in this session, is still not this adapter's to send.
  pi.send("notifier:declare", { v: 1, source: "other", events: [{ id: "other.thing", name: "Thing", when: "a thing" }] });
  pi.send("tool:asked", { what: "write" });
  assert.deepEqual(await lines(1), ["Permission question|asked write"]);
  const text = readFileSync(log, "utf8");
  assert.match(text, /adapter tool: dropped.*events\[0\]: needs \\"name\\" and \\"when\\".*events\[1\]: not a standard event/s);
});

test("in a match, null is also a field that is not there: [null, false] is missing or false", async () => {
  const { pi, told: lines } = withAdapters({
    "runs.json": { v: 1, source: "runs", events: [{ id: "subagent_complete", on: "runs:done", match: { awaited: [null, false], ok: true }, message: "{name}" }] },
  }, { events: told("subagent_complete") });
  pi.send("runs:done", { name: "awaited", ok: true, awaited: true });
  pi.send("runs:done", { name: "missing", ok: true });
  pi.send("runs:done", { name: "false", ok: true, awaited: false });
  pi.send("runs:done", { name: "null", ok: true, awaited: null });
  pi.send("runs:done", { name: "zero", ok: true, awaited: 0 });
  assert.deepEqual((await lines(3)).sort(), ["Subagent finished|false", "Subagent finished|missing", "Subagent finished|null"]);
});

test("what was dropped is named by its place in the file, whichever step dropped it", async () => {
  const log = join(folder, "notifier.debug.log");
  rmSync(log, { force: true });
  const { pi, told: lines } = withAdapters({
    "mixed.json": { v: 1, source: "mixed", events: [
      { id: "permission" },
      { id: "mixed.nameless", on: "mixed:x" },
      { id: "permission", on: "mixed:x", message: "third" },
    ] },
  }, { debug: true, events: told("permission") });
  pi.send("mixed:x", {});
  assert.deepEqual(await lines(1), ["Permission question|third"]);
  const text = readFileSync(log, "utf8");
  assert.match(text, /events\[0\]: each entry needs \\"id\\" and \\"on\\"/);
  assert.match(text, /events\[1\]: needs \\"name\\" and \\"when\\"/);
  assert.doesNotMatch(text, /events\[0\]: needs \\"name\\"/);
});

test("an event of another version than the one an adapter matches is not read as it", () => {
  const pi = loaded({ bell: false, events: { question: { bell: true } } });
  const asked = () => bells(() => pi.fire("ui_prompt_start", { kind: "select" }, running));
  pi.send("permissions:dialog", { v: 2, open: true });
  pi.send("permissions:dialog", { open: true });
  assert.equal(asked(), 1);
});

test("each adapter's dialogs are counted on their own: a close of one takes nothing from another's open", () => {
  const pi = loaded({ bell: false, events: { question: { bell: true } } });
  const asked = () => bells(() => pi.fire("ui_prompt_start", { kind: "select" }, running));
  pi.send("permissions:dialog", { v: 1, open: true });
  pi.send("super-footer:dialog", { v: 1, open: false });
  pi.send("notifier:dialog", { v: 1, open: false });
  assert.equal(asked(), 0, "the permissions extension's dialog is still open");
  pi.send("permissions:dialog", { v: 1, open: false });
  assert.equal(asked(), 1);
});

test("an adapter file over 64 KB, or a folder of adapters that cannot be read, is said, not taken for none", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const log = join(folder, "notifier.debug.log");
  rmSync(log, { force: true });
  withAdapters({ "big.json": JSON.stringify({ v: 1, source: "big", about: "x".repeat(70 * 1024) }) }, { debug: true });
  assert.match(readFileSync(log, "utf8"), /adapter big not used.*it is not a regular file, or it is larger than 64 KB/);
  rmSync(log, { force: true });
  execFileSync("chmod", ["000", userAdapters]);
  try {
    loaded({ debug: true });
  } finally {
    execFileSync("chmod", ["755", userAdapters]);
  }
  assert.match(readFileSync(log, "utf8"), /adapter notifier-adapters not used.*the folder could not be read/);
});

test("an extension's own dialog, heard through its adapter, is not told as a question while it is open", () => {
  const pi = loaded({ bell: false, events: { question: { bell: true } } });
  const asked = () => bells(() => pi.fire("ui_prompt_start", { kind: "select" }, running));
  for (const source of ["permissions", "super-footer", "copy-shortcut", "sync", "toolsets"]) {
    pi.send(`${source}:dialog`, { v: 1, open: true });
    assert.equal(asked(), 0, source);
    pi.send(`${source}:dialog`, { v: 1, open: false });
    assert.equal(asked(), 1, source);
  }
});

test("a user's adapter declares its extension's events, sends the one whose fields match, and shows only the fields it names", async () => {
  const { pi, told: lines } = withAdapters({
    "pi-subagents.json": {
      v: 1, source: "pi-subagents",
      events: [
        { id: "subagent_complete", on: "subagent:async-complete", message: "{agent}" },
        { id: "subagent_complete", on: "task:subagent:lifecycle", match: { status: "completed" }, message: "{agent}: {description}" },
        { id: "pi-subagents.failed", name: "Subagent failed", when: "a subagent fails", on: "task:subagent:lifecycle", match: { status: ["failed", "aborted"] }, title: "Failed", message: "{agent} {result.code} {missing.field}" },
      ],
    },
  }, { events: { ...told("subagent_complete"), "pi-subagents.failed": { command: true, message: "{message}" } } });
  assert.deepEqual(settings().events["pi-subagents.failed"].name, "Subagent failed");
  pi.send("task:subagent:lifecycle", { id: "r1", status: "started", agent: "worker" });
  pi.send("task:subagent:lifecycle", { id: "r1", status: "completed", agent: "worker", description: "Reviews code", task: "sk-secret-2" });
  pi.send("task:subagent:lifecycle", { id: "r2", status: "aborted", agent: "scout", result: { code: 3 } });
  pi.send("subagent:async-complete", { agent: "bg", output: "sk-secret-3" });
  const text = await lines(3);
  assert.deepEqual(text.sort(), ["Subagent finished|worker: Reviews code", "Failed|scout 3", "Subagent finished|bg"].sort());
});

test("a user's adapter takes the place of the one its extension brings; a file that is not an adapter is not used, and the log says why", async () => {
  const log = join(folder, "notifier.debug.log");
  rmSync(log, { force: true });
  const { pi } = withAdapters({
    "permissions.json": { v: 1, source: "permissions" },
    "broken.json": "{ not json sk-secret-4",
    "other.json": { v: 1, source: "someone-else" },
    "many.json": { v: 1, source: "many", events: [{ id: "many.x", on: "many:x", match: { "a b": 1 } }, { on: "many:y" }] },
  }, { debug: true, bell: true });
  assert.equal(bells(() => pi.send("permissions:question", { v: 1, kind: "tool", tool: "write" })), 0, "the user's empty adapter for permissions");
  const text = readFileSync(log, "utf8");
  assert.match(text, /adapter broken not used.*it is not valid JSON/);
  assert.match(text, /adapter other not used.*its \\?"source\\?" does not match the file name \(other\)/);
  assert.match(text, /adapter many: dropped.*events\[0\].*events\[1\]/s);
  assert.doesNotMatch(text, /sk-secret/);
});

test("any extension brings its adapter beside its entry file: heard once however often it is installed, under its own name only, and only where it is loaded", async () => {
  const log = join(folder, "notifier.debug.log");
  rmSync(log, { force: true });
  const installed = (path, source, text = { v: 1, source, events: [{ id: `${source}.done`, name: "Done", when: "done", on: `${source}:done`, message: "{at}" }] }) => {
    const at = join(temporarySync("brought-"), path);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "index.ts"), "");
    writeFileSync(join(at, "notifier-adapter.json"), typeof text === "string" ? text : JSON.stringify(text));
    return join(at, "index.ts");
  };
  const todo = installed("todo", "todo");
  // The same extension from its own npm package, which Pi names after the package and loads later: its adapter is not
  // used. And one reached through a link with another name.
  const again = installed("extensions/todo", "todo", { v: 1, source: "todo", events: [{ id: "todo.done", name: "Done", when: "done", on: "todo:done", message: "second" }] });
  const linked = join(temporarySync("linked-"), "my-link.ts");
  symlinkSync(installed("linked", "linked"), linked);
  const commands = [
    commandOf(todo),
    { name: "y", source: "extension", sourceInfo: { path: again, source: "npm:my-todo", origin: "package", baseDir: join(again, "../../..") } },
    commandOf(linked), commandOf(installed("thief", "permissions")), commandOf(installed("bad", "bad", "{ not json")),
  ];
  const { pi, told: lines } = withAdapters({}, { debug: true, events: { "todo.done": { command: true, message: "{message}" }, "linked.done": { command: true, message: "{message}" } } }, commands);
  pi.send("todo:done", { at: "1" });
  pi.send("linked:done", { at: "2" });
  pi.send("permissions:done", { at: "3" });
  assert.deepEqual((await lines(2)).map((line) => line.split("|")[1]).sort(), ["1", "2"]);
  const text = readFileSync(log, "utf8");
  assert.match(text, /adapter thief not used.*not the name of the extension \(thief\)/);
  assert.match(text, /adapter bad not used.*it is not valid JSON/);
  // Not loaded: nothing of it is heard.
  const alone = loaded({}, { commands: [] });
  assert.equal(bells(() => alone.send("permissions:question", { v: 1, kind: "tool", tool: "write" })), 0);
});

test("the user's adapter takes the place of the one an extension brings under any of its names", () => {
  const entry = PERMISSIONS.sourceInfo.path;
  const commands = [{ name: "y", source: "extension", sourceInfo: { path: entry, source: "npm:pi-lot-pack-permissions", origin: "package", baseDir: join(entry, "../../..") } }];
  const question = { v: 1, kind: "tool", tool: "write" };
  const { pi: brought } = withAdapters({}, {}, commands);
  assert.equal(bells(() => brought.send("permissions:question", question)), 1);
  for (const name of ["permissions", "pi-lot-pack-permissions"]) {
    const { pi } = withAdapters({ [`${name}.json`]: { v: 1, source: name } }, {}, commands);
    assert.equal(bells(() => pi.send("permissions:question", question)), 0, name);
  }
});

test("a least time holds an event of a run that was shorter, and never one that comes while Pi is idle", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
  const todo = { v: 1, source: "todo", events: [{ id: "todo.done", name: "Done", when: "done" }] };
  const ready = (config) => { const pi = loaded(config); pi.send("notifier:declare", todo); return pi; };
  const sent = (pi, event) => bells(() => pi.send("notifier:notify", { v: 1, event }));
  const idlePi = ready({ minDuration: 1000 });
  assert.deepEqual([sent(idlePi, "todo.done"), sent(idlePi, "subagent_complete")], [1, 1], "idle");
  for (const [ran, rung] of [[0, 0], [999, 0], [1000, 1]]) {
    const pi = ready({ minDuration: 1000 });
    pi.fire("agent_start", {});
    t.mock.timers.tick(ran);
    assert.equal(sent(pi, "todo.done"), rung, `in a run, after ${ran} ms`);
  }
});

test("the command's own least time does the same", async () => {
  const { runCommand } = await import("../delivery-adapters.ts");
  const config = { command: { enabled: true, path: "/usr/bin/true", minDuration: 1000 } };
  const ran = async (durationMs) => await runCommand(config, { event: "complete", durationMs }, "", "");
  assert.deepEqual([await ran(undefined), await ran(0), await ran(999), await ran(1000)], [true, undefined, undefined, true]);
});

test("an event of Pi's without its own sound, notification or bell follows the general one; its own wins", () => {
  for (const event of ["complete", "error", "question", "permission", "subagent_complete"]) for (const channel of ["sound", "notification", "bell"]) {
    const on = (config) => { writeFileSync(file, JSON.stringify(config)); return channelOn(loadConfigOrDefault(), event, channel); };
    assert.equal(on({}), channel !== "bell", `${event} ${channel}: nothing set`);
    assert.deepEqual([on({ [channel]: false }), on({ [channel]: true })], [false, true], `${event} ${channel}: the general one`);
    assert.deepEqual([on({ [channel]: false, events: { [event]: { [channel]: true } } }), on({ [channel]: true, events: { [event]: { [channel]: false } } })], [true, false], `${event} ${channel}: its own`);
  }
});

// Imported sounds.

/** A WAV file of a tone: `seconds` long, at `rate`, in `channels`, `gain` loud. */
function toneFile(seconds, { rate = 44_100, channels = 2, gain = 0.5 } = {}) {
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * channels * 2);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels; channel++) data.writeInt16LE(Math.round(gain * 32767 * Math.sin((2 * Math.PI * 660 * frame) / rate)), (frame * channels + channel) * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * channels * 2, 28); head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

test("a WAV of any rate and channels is read as one channel at the notifier's rate", () => {
  const samples = readWav(toneFile(0.5));
  assert.equal(samples.length, RATE / 2);
  assert.ok(Math.abs(Math.max(...samples) - 0.5) < 0.01);
  assert.equal(readWav(Buffer.from("not a sound")), undefined);
  assert.ok(isNotifierWav(wav(samples)));
  assert.equal(isNotifierWav(toneFile(0.1)), false);
});

test("an imported sound is saved as loud as the others, in the notifier's format, under its name", async () => {
  const source = join(home, "My Door Bell!.wav");
  writeFileSync(source, toneFile(0.8, { gain: 0.05 }));
  const prepared = await prepareImport(source);
  assert.equal(prepared.ok, true);
  assert.equal(nameFromFile(source), "my-door-bell");
  saveImported("my-door-bell", prepared.samples);
  const saved = readFileSync(importedPath("my-door-bell"));
  assert.ok(isNotifierWav(saved));
  assert.ok(Math.abs(loudness(readWav(saved)) - -14) < 1, `${loudness(readWav(saved))} dBFS`);
  writeFileSync(join(importedFolder(), "notes.txt"), "x");
  assert.deepEqual(listImported(), { names: ["my-door-bell"], unusable: 1 });
  // The name is taken, by a sound or by a file that cannot play: nothing is replaced.
  const before = readFileSync(importedPath("my-door-bell"));
  assert.equal(saveImported("my-door-bell", prepared.samples.map((sample) => sample / 2)), false);
  assert.deepEqual(readFileSync(importedPath("my-door-bell")), before);
  writeFileSync(importedPath("odd"), "a file put there by hand");
  assert.equal(saveImported("odd", prepared.samples), false);
  assert.equal(readFileSync(importedPath("odd"), "utf8"), "a file put there by hand");
  assert.deepEqual(readdirSync(importedFolder()).filter((name) => name.endsWith(".tmp")), []);
  rmSync(importedPath("odd"));
  rmSync(join(importedFolder(), "notes.txt"));
});

test("what else is in the folder of imported sounds is counted, not read: a folder, a pipe, a large file", { skip: process.platform === "win32" }, () => {
  mkdirSync(join(importedFolder(), "folder.wav"), { recursive: true });
  execFileSync("mkfifo", [importedPath("pipe")]);
  writeFileSync(importedPath("large"), wav(new Float64Array(RATE * 6)));
  try {
    assert.deepEqual(listImported(), { names: ["my-door-bell"], unusable: 3 });
  } finally {
    rmSync(join(importedFolder(), "folder.wav"), { recursive: true });
    rmSync(importedPath("pipe"));
    rmSync(importedPath("large"));
  }
});

test("a file that is missing, a folder, too big, too long, silent or no sound is refused, and says why", async () => {
  const kind = async (path) => { const prepared = await prepareImport(path); return prepared.ok ? "ok" : prepared.problem.kind; };
  assert.equal(await kind(join(home, "nothing.wav")), "missing");
  assert.equal(await kind(home), "not-a-file");
  const long = join(home, "long.wav");
  writeFileSync(long, toneFile(5.5, { rate: 8000, channels: 1 }));
  assert.equal(await kind(long), "too-long");
  const quiet = join(home, "quiet.wav");
  writeFileSync(quiet, toneFile(1, { gain: 0 }));
  assert.equal(await kind(quiet), "silent");
  const text = join(home, "text.mp3");
  writeFileSync(text, "not a sound at all");
  assert.equal(await kind(text), "unreadable");
  // A small file whose head says it plays for hours is refused from its head, before its samples are read.
  const slow = toneFile(0.001, { rate: 8000, channels: 1 });
  slow.writeUInt32LE(1, 24);
  const hours = join(home, "hours.wav");
  writeFileSync(hours, Buffer.concat([slow.subarray(0, 40), Buffer.from([0x00, 0x00, 0x40, 0x00]), Buffer.alloc(4 * 1024 * 1024)]));
  assert.equal(await kind(hours), "too-long");
  const big = join(home, "big.wav");
  writeFileSync(big, Buffer.alloc(21 * 1024 * 1024));
  assert.equal(await kind(big), "too-big");
  rmSync(big);
});

test("on macOS, a file afconvert reads is imported", { skip: process.platform !== "darwin" }, async () => {
  const source = join(home, "tone.wav");
  writeFileSync(source, toneFile(0.6));
  const m4a = join(home, "tone.m4a");
  execFileSync("/usr/bin/afconvert", ["-f", "m4af", "-d", "aac", source, m4a]);
  const prepared = await prepareImport(m4a);
  assert.equal(prepared.ok, true);
  assert.ok(Math.abs(prepared.samples.length / RATE - 0.6) < 0.1);
  const long = join(home, "long-tone.wav");
  writeFileSync(long, toneFile(6));
  const longM4a = join(home, "long-tone.m4a");
  execFileSync("/usr/bin/afconvert", ["-f", "m4af", "-d", "aac", long, longM4a]);
  const refused = await prepareImport(longM4a);
  assert.equal(refused.ok ? "ok" : refused.problem.kind, "too-long");
});

test("a path as a terminal gives it: quoted, with escaped spaces, or from the home folder", () => {
  assert.equal(pathFromInput("'/a b/c.wav'"), "/a b/c.wav");
  assert.equal(pathFromInput('  "/a b/c.wav" '), "/a b/c.wav");
  assert.equal(pathFromInput("/a\\ b/c.wav"), "/a b/c.wav");
  assert.equal(pathFromInput("~/s.wav"), join(homedir(), "s.wav"));
  // On Windows a backslash separates folders.
  assert.ok(pathFromInput("C:\\Sounds\\bell.wav", "win32").endsWith("C:\\Sounds\\bell.wav"));
});

test("a removed imported sound: built-in events play their own again, a custom event the first sound no event plays", async () => {
  writeFileSync(file, JSON.stringify({ events: { "todo.done": { name: "Done", when: "done", tone: "imported:my-door-bell" } } }));
  setEventTone("error", "imported:my-door-bell");
  forgetImportedTone("my-door-bell");
  const config = loadConfigOrDefault();
  assert.equal(toneOf(config, "error"), "trombone");
  assert.equal(toneOf(config, "todo.done"), "bloom", "kalimba is the first event's; bloom is free");
  assert.equal(settings().events.error.tone, undefined);
  // Every sound that comes with the notifier is taken: the removed one is still in its folder, and is not given back.
  const { ALL_SOUNDS } = await import("../sounds.ts");
  const taken = Object.fromEntries(ALL_SOUNDS.map((tone, place) => [`many.e${place}`, { name: `E${place}`, when: "x", tone }]));
  writeFileSync(file, JSON.stringify({ events: { ...taken, "todo.done": { name: "Done", when: "done", tone: "imported:my-door-bell" } } }));
  assert.ok(listImported().names.includes("my-door-bell"));
  forgetImportedTone("my-door-bell");
  assert.equal(settings().events["todo.done"].tone, ALL_SOUNDS[0]);
});
