// /notifier's page in the real list view and the permission extension's one view, on a modelled Pi screen.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ends, settled, stays, until } from "../../../test/support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { piScreen } from "../../../test/permissions/support/pi-screen.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

const home = temporarySync("notifier-page-");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
// Not the terminal these tests run in: a test that needs one (Ghostty, Rex) says so itself.
const { default: extension } = await import("../index.ts");

const folder = join(home, "agent/pi-lot-pack");
const file = join(folder, "notifier.json");
mkdirSync(folder, { recursive: true });
const local = join(folder, "notifier-local.json");
test.beforeEach(() => { rmSync(file, { force: true }); rmSync(local, { force: true }); });

const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const LEFT = "\x1b[D";
const SPACE = " ";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const saved = () => JSON.parse(readFileSync(file, "utf8"));
const row = (lines, name) => lines.find((line) => line.includes(name));

/**
 * The command, run as Pi runs it. `go` presses keys and gives what is drawn after them. `declared`: what other
 * extensions declare to the notifier first, through its protocol.
 */
/** A command of an extension of this pack, as Pi lists one loaded from its folder. */
const ofPack = (name) => ({ name: `${name}-command`, source: "extension", sourceInfo: { path: fileURLToPath(new URL(`../../${name}/index.ts`, import.meta.url)), source: "local", origin: "top-level" } });
/** The extensions of this pack, loaded as in a real session: each brings its adapter. */
const PACK = ["copy-shortcut", "permissions", "super-footer", "sync", "toolsets"].map(ofPack);

async function opened({ declared = [], sent = [], commands = [], pack = true, rows = 40, width = 100 } = {}) {
  try { initTheme(); } catch { /* already */ }
  let command;
  const bus = new Map();
  const emitted = [];
  const handlers = new Map();
  extension({ on: (name, handler) => handlers.set(name, handler), getCommands: () => [...(pack ? PACK : []), ...commands], getAllTools: () => [], events: { on: (channel, handler) => bus.set(channel, handler), emit: (channel, payload) => emitted.push({ channel, payload }) }, registerCommand: (_name, options) => { command = options; } });
  // The adapters are read when a session starts. Without a UI, as nothing here ends the session: it would listen to the terminal on.
  handlers.get("session_start")({}, { hasUI: false });
  for (const declaration of declared) bus.get("notifier:declare")({ v: 1, ...declaration });
  for (const [channel, payload] of sent) bus.get(channel)(payload);
  const terminal = piScreen({ rows, width });
  let closed = false;
  const page = command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui }).finally(() => { closed = true; });
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  const close = async () => { for (let i = 0; i < 4 && !closed; i++) { terminal.press(ESC); await settled(); } await ends(page, "the page"); await until(() => terminal.editorShown, "the view closed"); };
  return { go, shown, close, terminal, emitted, page };
}

/** A command of an extension in an npm package, as Pi lists it. */
const fromPackage = (name) => ({ name, source: "extension", sourceInfo: { path: `/npm/${name}/index.ts`, source: `npm:${name}`, scope: "user", origin: "package", baseDir: `/npm/${name}` } });
/** In Connect your extensions: the rows of the adapters that the extensions of this pack bring, before the extensions. */
const SHIPPED = PACK.length;
const adaptersFolder = join(home, "agent/pi-lot-pack/notifier-adapters");
const readLocalFile = () => JSON.parse(readFileSync(local, "utf8"));

test("Space on the first row turns all notifications off and on, and what else the file holds stays", async () => {
  writeFileSync(file, JSON.stringify({ enabled: true, debug: true, events: { plan_exit: { sound: true } }, titles: { complete: "Mine" } }));
  const { go, shown, close, terminal } = await opened();
  assert.match(row(shown(), "All notifications"), /All notifications\s+on/);
  assert.match(row(await go(SPACE), "All notifications"), /All notifications\s+off/);
  assert.equal(saved().enabled, false);
  assert.match(row(await go(SPACE), "All notifications"), /All notifications\s+on/);
  assert.deepEqual(saved(), { enabled: true, debug: true, events: { plan_exit: { sound: true } }, titles: { complete: "Mine" } });
  await close();
  assert.equal(terminal.opened, 1);
  assert.ok(terminal.editorShown);
});

test("When Pi is in front holds a switch for sounds and one for desktop notifications, at the end of the main page", async () => {
  writeFileSync(file, JSON.stringify({ debug: true }));
  const { go, shown, close } = await opened();
  const at = (name) => shown().findIndex((line) => line.includes(name));
  assert.ok(at("Events from other extensions") >= 0 && at("When Pi is in front") > at("Events from other extensions"), shown().join("\n"));
  assert.match(row(shown(), "Sound      "), /Sound\s+on$/);
  assert.match(row(shown(), "Desktop notification "), /Desktop notification\s+off$/);
  // Down until the cursor is on this Sound, the only row that bears the word alone.
  for (let i = 0; i < 40 && !shown().some((line) => /→ Sound\s+on/.test(line)); i++) await go(DOWN);
  assert.ok(shown().some((line) => line.includes("Plays sounds even when Pi is in front. Works in Ghostty only.")), shown().join("\n"));
  await go(SPACE);
  assert.deepEqual(saved(), { debug: true, whenInFront: { sound: false } });
  await go(DOWN, SPACE);
  assert.deepEqual(saved(), { debug: true, whenInFront: { sound: false, notification: true } });
  assert.match(row(shown(), "→ Desktop notification"), /on$/);
  await close();
});

test("the page is the notifier's own dialog: opened while the model runs, it is not told as a question", async () => {
  const view = await opened();
  const dialogs = () => view.emitted.filter((one) => one.channel === "notifier:dialog").map((one) => one.payload.open);
  assert.deepEqual(dialogs(), [true]);
  await view.close();
  assert.deepEqual(dialogs(), [true, false]);
});

test("an event's sound is chosen from every sound, those made for it first; choosing one saves it and plays it", async () => {
  // A sound command of the test's own, so that choosing plays nothing aloud and says what it would play.
  const played = join(home, "played.out");
  const player = join(home, "player.sh");
  writeFileSync(player, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(played)}\n`);
  chmodSync(player, 0o755);
  // A name that is no sound is left out, and the event plays its default.
  writeFileSync(file, JSON.stringify({ soundCommand: player, events: { complete: { tone: "nothing" } } }));
  const { go, close } = await opened();
  const page = await go(DOWN, DOWN, DOWN, ENTER);
  assert.match(row(page, "Sound to play"), /Sound to play\s+Kalimba/);
  const sounds = await go(DOWN, ENTER);
  assert.ok(row(sounds, "Which sound should play when Pi finishes?"), sounds.join("\n"));
  assert.match(row(sounds, "Kalimba"), /Kalimba\s+in use/);
  assert.ok(row(sounds, "Four notes going up, on a thumb piano."), "the help of the sound with the cursor");
  assert.ok(row(sounds, "Sounds made for other events"));
  assert.equal(row(sounds, "Knock"), undefined, "another event's sounds are a page of their own");
  const chosen = await go(DOWN, ENTER);
  assert.match(row(chosen, "Synth pad"), /Synth pad\s+in use/);
  assert.doesNotMatch(row(chosen, "Kalimba"), /in use/);
  assert.equal(saved().events.complete.tone, "bloom");
  await until(() => existsSync(played) && readFileSync(played, "utf8").endsWith("/sounds/bloom.wav"), "the chosen sound played");
  // A sound made for another event: the row of that event, then the sound.
  const permission = await go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(permission.join(" ").replace(/\s+/g, " ").includes("These were made for when Pi asks whether to allow a command or tool."), permission.join("\n"));
  await go(ENTER);
  assert.equal(saved().events.complete.tone, "knock");
  await until(() => readFileSync(played, "utf8").endsWith("/sounds/knock.wav"), "the chosen sound played");
  assert.match(row(await go(LEFT), "Permission question"), /Permission question\s+Knock in use/);
  assert.match(row(await go(LEFT), "Sound to play"), /Sound to play\s+Knock/);
  await close();
});

test("p plays a sound without choosing it: on an event's row its sound, in the list of sounds the one under the cursor", async () => {
  const played = join(home, "played-p.out");
  const player = join(home, "player-p.sh");
  writeFileSync(player, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(played)}\n`);
  chmodSync(player, 0o755);
  const settings = { soundCommand: player, events: { error: { tone: "nope" } } };
  writeFileSync(file, JSON.stringify(settings));
  const { go, shown, close } = await opened();
  // The cursor on Error: p is offered, and it plays the event's sound.
  const main = await go(DOWN, DOWN, DOWN, DOWN);
  assert.ok(row(main, "Pi stopped because of an error."), main.join("\n"));
  assert.match(row(main, "Error"), /Error · Pi\s+Low buzz, desktop notification/);
  assert.ok(main.some((line) => /\bp play\b/.test(line)), main.join("\n"));
  await go("p");
  await until(() => existsSync(played) && readFileSync(played, "utf8").endsWith("/sounds/nope.wav"), "the event's sound played");
  // On the event's page, p on Sound to play plays the event's sound too.
  await go(ENTER, DOWN);
  rmSync(played);
  await go("p");
  await until(() => existsSync(played) && readFileSync(played, "utf8").endsWith("/sounds/nope.wav"), "the event's sound played from its page");
  // In the list of sounds, p plays the one under the cursor, and the event keeps its own.
  await go(ENTER);
  const sounds = await go(DOWN, "p");
  assert.ok(row(sounds, "Which sound should play when Pi stops because of an error?"), sounds.join("\n"));
  await until(() => readFileSync(played, "utf8").endsWith("/sounds/trombone.wav"), "the sound under the cursor played");
  assert.deepEqual(saved(), settings);
  assert.match(row(shown(), "Low buzz"), /Low buzz\s+in use/);
  await close();
});

test("an event's page turns one channel for that event only, and its row shows what is on", async () => {
  const { go, shown, close, terminal } = await opened();
  // The row names the sound, so that the page says which sound means which event.
  assert.match(row(shown(), "Pi finished"), /Pi finished · Pi\s+Kalimba, desktop notification/);
  const page = await go(DOWN, DOWN, DOWN, ENTER);
  assert.ok(row(page, "How should you be notified when Pi finishes?"), page.join("\n"));
  assert.match(row(page, "Sound"), /Sound\s+on/);
  assert.match(row(page, "Terminal bell"), /Terminal bell\s+off/);
  assert.ok(row(page, "Plays a sound for this event."), "the help of the row with the cursor");
  assert.match(row(await go(SPACE), "Sound"), /Sound\s+off/);
  assert.deepEqual(saved().events, { complete: { sound: false } });
  const main = await go(ESC);
  assert.match(row(main, "Pi finished"), /Pi finished · Pi\s+desktop notification/);
  // The row names no sound now, so p plays none from it.
  assert.ok(row(main, "Pi finished and is ready for your next message."), main.join("\n"));
  assert.ok(!main.some((line) => /\bp play\b/.test(line)), main.join("\n"));
  assert.match(row(main, "Error"), /Error · Pi\s+Sad trombone, desktop notification/);
  await close();
  assert.equal(terminal.opened, 1);
  // From the first page to the last, no frame shows Pi's editor or an empty view.
  const first = terminal.frames.findIndex((frame) => !frame.editor);
  const last = terminal.frames.findLastIndex((frame) => !frame.editor);
  assert.ok(terminal.frames.slice(first, last + 1).every((frame) => !frame.editor && !frame.empty));
});

test("an event with every channel off reads off; a command that runs is said, because off would be untrue", async () => {
  writeFileSync(file, JSON.stringify({ events: { error: { sound: false, notification: false, bell: false } } }));
  let view = await opened();
  assert.match(row(view.shown(), "Error"), /Error · Pi\s+off/);
  await view.close();
  writeFileSync(file, JSON.stringify({ command: { enabled: true, path: "/bin/true" }, events: { error: { sound: false, notification: false, bell: false, command: true } } }));
  view = await opened();
  assert.match(row(view.shown(), "Error"), /Error · Pi\s+command/);
  const page = await view.go(DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(row(page, "A command from the settings file also runs"), page.join("\n"));
  await view.close();
});

test("a file that cannot be read says so, and stays as it is", async () => {
  writeFileSync(file, "{ broken");
  const { go, close, terminal } = await opened();
  await go(SPACE);
  // The file is readable and writable, so no reason is said that was not checked.
  assert.ok(terminal.saw(`The change was not saved. Check ${file}, then try again.`), "said in the page");
  assert.equal(readFileSync(file, "utf8"), "{ broken");
  await close();
});

test("a row another window changed is not acted on", async () => {
  writeFileSync(file, JSON.stringify({ enabled: true }));
  const { go, close, terminal } = await opened();
  writeFileSync(file, JSON.stringify({ enabled: false }));
  await go(SPACE);
  assert.equal(saved().enabled, false, "still as the other window left it");
  assert.ok(terminal.saw("This setting changed in another Pi window"), "said in the page");
  await close();
});

test("a link to the synced file stays a link", async () => {
  const target = join(home, "synced.json");
  writeFileSync(target, JSON.stringify({ enabled: true }));
  symlinkSync(target, file);
  const { go, close } = await opened();
  await go(SPACE);
  assert.ok(lstatSync(file).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(target, "utf8")).enabled, false);
  await close();
  rmSync(target);
});

test("with no UI the command reports the status", async () => {
  let command;
  extension({ on() {}, events: { on() {} }, registerCommand: (_name, options) => { command = options; } });
  const notices = [];
  await command.handler("", { hasUI: false, ui: { notify: (message) => notices.push(message) } });
  assert.deepEqual(notices, ["Notifications are on."]);
});

test("with a UI but no terminal the page is Pi's own dialog, as /permissions is", async () => {
  writeFileSync(file, JSON.stringify({ enabled: true }));
  let command;
  extension({ on() {}, events: { on() {} }, registerCommand: (_name, options) => { command = options; } });
  const asked = [];
  const answers = ["All notifications: on", "Close"];
  await command.handler("", { mode: "rpc", hasUI: true, ui: { notify() {}, select: async (title, options) => { asked.push(options); return answers.shift(); } } });
  assert.equal(saved().enabled, false);
  assert.ok(asked[1].includes("All notifications: off"), asked[1].join(", "));
});

test("the help of each row on the main page fits one line", async () => {
  const { words } = await import("../copy.ts");
  for (const help of [words.allHelp, words.inFront.soundHelp, words.inFront.notificationHelp, words.connect.help, words.check.help, ...Object.values(words.events).map((event) => event.help), words.sourceHelp("x".repeat(32))]) assert.ok(help.length <= 76, help);
});

test("desktop notifications turned off in the settings say off and why, and their switch is not offered", async () => {
  writeFileSync(file, JSON.stringify({ notificationSystem: "none" }));
  const { go, shown, close, terminal } = await opened();
  assert.match(row(shown(), "Pi finished"), /Pi finished · Pi\s+Kalimba/);
  assert.doesNotMatch(row(shown(), "Pi finished"), /desktop/);
  assert.match(row(shown(), "Desktop notifications"), /Desktop notifications\s+off/);
  const page = await go(DOWN, DOWN, DOWN, ENTER, DOWN, DOWN);
  assert.match(row(page, "Desktop notification"), /Desktop notification\s+off/);
  await go(SPACE);
  await go(ENTER);
  assert.ok(terminal.saw(/Desktop notifications are off because notificationSystem is none in /));
  assert.deepEqual(saved(), { notificationSystem: "none" });
  await close();
});

test("desktop notifications through Ghostty are available also where this process cannot tell the terminal is Ghostty", async () => {
  writeFileSync(file, JSON.stringify({ notificationSystem: "ghostty" }));
  const before = process.env.TERM_PROGRAM;
  process.env.TERM_PROGRAM = "tmux";
  try {
    const { go, close } = await opened();
    const page = await go(DOWN, DOWN, DOWN, ENTER, DOWN, DOWN);
    assert.doesNotMatch(row(page, "Desktop notification"), /not available/);
    await close();
  } finally {
    if (before === undefined) delete process.env.TERM_PROGRAM; else process.env.TERM_PROGRAM = before;
  }
});
test("with all notifications off the rows are dim, and an event's page says nothing is sent", async () => {
  writeFileSync(file, JSON.stringify({ enabled: false }));
  try { initTheme(); } catch { /* already */ }
  let command;
  extension({ on() {}, events: { on() {} }, registerCommand: (_name, options) => { command = options; } });
  const terminal = piScreen({ rows: 40, width: 100 });
  const painted = [];
  const custom = terminal.ui.custom;
  terminal.ui.custom = (factory, options) => custom((tui, theme, keys, done) => factory(tui, { ...theme, fg: (color, text) => { painted.push([color, text]); return text; } }, keys, done), options);
  const page = command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui });
  await settled();
  terminal.shown();
  assert.ok(painted.some(([color, text]) => color === "dim" && text.includes("Pi finished")), "the event rows are dim");
  assert.ok(!painted.some(([color, text]) => color === "dim" && text.includes("All notifications")), "the switch is not");
  for (const name of ["Connect your extensions", "Desktop notifications"]) assert.ok(!painted.some(([color, text]) => color === "dim" && text.includes(name)), `${name} still works, so it is not dim`);
  for (let i = 0; i < 3; i++) { terminal.press(DOWN); await settled(); } terminal.press(ENTER); await settled();
  assert.ok(terminal.shown().map(strip).some((line) => line.includes("All notifications are off, so this event sends nothing.")));
  for (let i = 0; i < 3; i++) { terminal.press(ESC); await settled(); }
  await ends(page, "the page"); await until(() => terminal.editorShown, "the view closed");
});

test("two processes that save at once leave a file that can be read", async () => {
  writeFileSync(file, JSON.stringify({ enabled: true }));
  const config = new URL("../notifier-config.ts", import.meta.url).href;
  const script = (event) => `const { setEventChannel } = await import(${JSON.stringify(config)}); for (let i = 0; i < 150; i++) { try { setEventChannel(${JSON.stringify(event)}, "sound", i % 2 === 0); } catch {} }`;
  const run = (event) => new Promise((done) => execFile(process.execPath, ["--no-warnings", "--input-type=module", "-e", script(event)], { env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: join(home, "agent") } }, done));
  await Promise.all([run("complete"), run("error")]);
  assert.ok(saved().enabled);
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith(".tmp")), []);
});

test("a standard event no extension sends says so, on its row and its page; one an extension declared shows what is on", async () => {
  // The permission question is declared by the adapter that comes with this pack for its permissions extension.
  let view = await opened();
  assert.match(row(view.shown(), "Permission question"), /Permission question · extension\s+Phone trill, desktop notification/);
  assert.match(row(view.shown(), "Subagent finished"), /Subagent finished · extension\s+no extension sends it/);
  // Its row names no sound, so p plays none from it.
  const onIt = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN);
  assert.ok(row(onIt, "A subagent from another extension finished its work."), onIt.join("\n"));
  assert.ok(!onIt.some((line) => /\bp play\b/.test(line)), onIt.join("\n"));
  const page = await view.go(ENTER);
  assert.ok(page.join(" ").replace(/\s+/g, " ").includes("No extension in this session sends this event."), page.join("\n"));
  await view.close();
  view = await opened({ declared: [{ source: "pi-subagents", events: [{ id: "subagent_complete" }] }] });
  assert.doesNotMatch(row(view.shown(), "Subagent finished"), /no extension sends it/);
  await view.close();
});

test("Connect your extensions lists each adapter under Connected: whose it is and whether its extension was heard", async () => {
  const view = await opened({ sent: [["permissions:dialog", { v: 1, open: false }]] });
  const page = await view.go(DOWN, ENTER);
  assert.ok(row(page, "Connected"), page.join("\n"));
  assert.match(row(page, "permissions"), /permissions\s+comes with the extension, last heard \d/);
  assert.match(row(page, "super-footer"), /super-footer\s+comes with the extension, nothing heard yet/);
  assert.ok(row(page, "copy-shortcut"));
  // The folder this Pi reads the user's adapters from: the skill asks the user for it.
  assert.ok(row(page, "Your folder"), page.join("\n"));
  await view.go("\t", DOWN, ENTER);
  assert.ok(view.terminal.saw(join(home, "agent/pi-lot-pack/notifier-adapters")), "said in the page");
  await view.close();
});

test("Connect your extensions shows your adapter of an extension that is not loaded apart, with the entries that cannot be used, and a file that cannot be used", async () => {
  const yours = join(home, "agent/pi-lot-pack/notifier-adapters");
  mkdirSync(yours, { recursive: true });
  writeFileSync(join(yours, "broken.json"), "{");
  writeFileSync(join(yours, "todo.json"), JSON.stringify({ v: 1, source: "todo", events: [{ id: "subagent_complete", on: "todo:done" }, { id: "subagent_complete" }] }));
  try {
    const view = await opened();
    // The main page counts the file that cannot be used, not only the extensions.
    assert.match(row(view.shown(), "Connect your extensions"), /1 cannot be used/, view.shown().join("\n"));
    const page = await view.go(DOWN, ENTER);
    // No extension named todo is loaded: its adapter is not counted as connected, and says why.
    assert.ok(row(page, "Extension not found"), page.join("\n"));
    assert.match(row(page, "todo"), /todo\s+yours, extension not found/, page.join("\n"));
    assert.match(row(page, "broken"), /broken\s+not used/, page.join("\n"));
    // Each row's help, as the cursor passes it.
    const seen = [...page];
    for (let i = 0; i < 12; i++) seen.push(...await view.go(DOWN));
    const help = seen.join(" ").replace(/\s+/g, " ");
    assert.match(help, /No extension with a command or a tool has the name todo in this session/, help);
    assert.match(help, /Your adapter is .*todo\.json\. 1 entry cannot be used\./, help);
    assert.match(help, /broken\.json cannot be used because it is not valid JSON\./, help);
    await view.close();
  } finally {
    rmSync(yours, { recursive: true, force: true });
  }
});

test("a custom event is listed on the page of its extension, which is one row under the events of other extensions; while not loaded it says so, and it can be removed", async () => {
  let view = await opened({ declared: [{ source: "todo", events: [{ id: "todo.done", name: "Tasks done", when: "the tasks are done" }] }] });
  assert.ok(row(view.shown(), "Events from other extensions"));
  // The main page has a row for the extension, not for each of its events.
  assert.match(row(view.shown(), "todo"), /todo\s+Synth pad, desktop notification/);
  assert.equal(row(view.shown(), "Tasks done"), undefined, view.shown().join("\n"));
  assert.deepEqual(saved().events["todo.done"], { name: "Tasks done", when: "the tasks are done", tone: "bloom" });
  // Declared in this session, it cannot be removed: its extension would declare it again. After permissions, todo.
  const kept = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, "d");
  assert.match(row(kept, "todo"), /todo\s+Synth pad, desktop notification/, kept.join("\n"));
  assert.ok(saved().events["todo.done"]);
  assert.ok(row(kept, "Events sent by the extension todo."), kept.join("\n"));
  const events = await view.go(ENTER);
  assert.ok(row(events, "Events from todo"), events.join("\n"));
  assert.match(row(events, "Tasks done"), /Tasks done\s+Synth pad, desktop notification/);
  assert.ok(row(await view.go("d"), "Tasks done"));
  assert.ok(saved().events["todo.done"]);
  const page = await view.go(ENTER);
  assert.ok(row(page, "How should you be notified when the tasks are done?"), page.join("\n"));
  const sounds = await view.go(DOWN, ENTER);
  assert.ok(row(sounds, "Sounds that come with the notifier"), sounds.join("\n"));
  assert.match(row(sounds, "Pi finished"), /Synth pad in use/);
  await view.close();
  // Its extension is not loaded: the settings file still names it, on the extension's row and on its page.
  view = await opened();
  assert.match(row(view.shown(), "todo"), /todo\s+its extension is not loaded/);
  const inside = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.match(row(inside, "Tasks done"), /Tasks done\s+its extension is not loaded/);
  // d removes it at once, without asking.
  const after = await view.go("d");
  assert.equal(row(after, "Tasks done"), undefined, after.join("\n"));
  assert.equal(saved().events["todo.done"], undefined);
  assert.ok(row(after, "This extension has no events left."), after.join("\n"));
  // With its last event gone, the extension's row goes too.
  assert.equal(row(await view.go(ESC), "todo"), undefined);
  await view.close();
});

test("an extension that is not loaded is removed with all its events from its row on the main page, at once", async () => {
  writeFileSync(file, JSON.stringify({ events: { "todo.done": { name: "Tasks done", when: "the tasks are done" }, "todo.started": { name: "Tasks started", when: "the tasks start" } } }));
  const view = await opened();
  assert.match(row(view.shown(), "todo"), /todo\s+its extension is not loaded/);
  const after = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, "d");
  assert.equal(row(after, "todo"), undefined, after.join("\n"));
  assert.deepEqual(saved().events, {});
  await view.close();
});

test("the preset event an extension sends and its own events are one row for that extension; its page has each, and the preset one is the same setting as under Preset events", async () => {
  const view = await opened({ declared: [{ source: "pi-subagents", events: [{ id: "subagent_complete" }, { id: "pi-subagents.failed", name: "Subagent did not finish", when: "a subagent ends without success" }] }] });
  // Both groups, and permissions of this pack among the other extensions, as the preset event it sends.
  assert.match(row(view.shown(), "Preset events"), /Preset events/);
  assert.match(row(view.shown(), "Question from Pi"), /Question from Pi · Pi\s/);
  assert.match(row(view.shown(), "permissions"), /permissions\s+Phone trill, desktop notification/);
  // Set apart, the row says how many; the events themselves are on its page.
  assert.match(row(view.shown(), "pi-subagents"), /pi-subagents\s+2 events/);
  assert.equal(row(view.shown(), "Subagent did not finish"), undefined, view.shown().join("\n"));
  const events = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(row(events, "Events from pi-subagents"), events.join("\n"));
  assert.match(row(events, "Subagent finished"), /Subagent finished\s+Bubble, desktop notification/);
  assert.ok(row(events, "Subagent did not finish"), events.join("\n"));
  assert.ok(events.join(" ").replace(/\s+/g, " ").includes("The same setting is under Preset events."), events.join("\n"));
  // Its desktop notification turned off here is turned off under Preset events too.
  await view.go(ENTER, DOWN, DOWN, SPACE);
  assert.equal(saved().events.subagent_complete.notification, false);
  const back = await view.go(LEFT);
  assert.match(row(back, "Subagent finished"), /Subagent finished\s+Bubble\s+›?\s*$/);
  assert.match(row(await view.go(LEFT), "Subagent finished"), /Subagent finished · extension\s+Bubble\s+›?\s*$/);
  await view.close();
});

test("an extension's row plays its sound when all its events play the same one, and cannot remove a preset event it sends", async () => {
  writeFileSync(file, JSON.stringify({ events: { "todo.done": { name: "Tasks done", when: "the tasks are done", tone: "kalimba" }, "todo.started": { name: "Tasks started", when: "the tasks start", tone: "kalimba" } } }));
  const view = await opened({ declared: [{ source: "todo", events: [{ id: "todo.done", name: "Tasks done", when: "the tasks are done" }, { id: "todo.started", name: "Tasks started", when: "the tasks start" }] }] });
  // Set the same, the row says the setting, and p plays it.
  assert.match(row(view.shown(), "todo"), /todo\s+Kalimba, desktop notification/);
  const onPermissions = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN);
  // permissions sends a preset event: d is not offered, and pressing it removes nothing.
  assert.ok(!onPermissions.some((line) => /\bd remove\b/.test(line)), onPermissions.join("\n"));
  assert.ok(row(await view.go("d"), "permissions"));
  const onTodo = await view.go(DOWN);
  assert.ok(onTodo.some((line) => /\bp play\b/.test(line)), onTodo.join("\n"));
  // Set apart, it says how many, and nothing to play.
  await view.go(ENTER, ENTER, DOWN, DOWN, SPACE, ESC, ESC);
  const apart = view.shown();
  assert.match(row(apart, "todo"), /todo\s+2 events/, apart.join("\n"));
  assert.ok(!apart.some((line) => /\bp play\b/.test(line)), apart.join("\n"));
  await view.close();
});

test("beside a preset event's name, who sends it is drawn dim; the name itself is not", async () => {
  try { initTheme(); } catch { /* already */ }
  let command;
  extension({ on() {}, events: { on() {} }, registerCommand: (_name, options) => { command = options; } });
  const terminal = piScreen({ rows: 40, width: 100 });
  const painted = [];
  const custom = terminal.ui.custom;
  terminal.ui.custom = (factory, options) => custom((tui, theme, keys, done) => factory(tui, { ...theme, fg: (color, text) => { painted.push([color, text]); return text; } }, keys, done), options);
  const page = command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui });
  await settled();
  terminal.shown();
  assert.ok(painted.some(([color, text]) => color === "dim" && text === " · Pi"), "the mark of Pi is dim");
  assert.ok(painted.some(([color, text]) => color === "dim" && text === " · extension"), "the mark of an extension is dim");
  assert.ok(!painted.some(([color, text]) => color === "dim" && text.includes("Error")), "the name is not");
  terminal.press(ESC); await settled();
  await ends(page, "the page"); await until(() => terminal.editorShown, "the view closed");
});

test("choosing a sound another event plays asks first; No keeps the sound, Yes takes it", async () => {
  writeFileSync(file, JSON.stringify({ notificationSystem: "none", soundCommand: "/usr/bin/true" }));
  const view = await opened();
  // Pi finished, then its sounds, then the group made for an error, then Sad trombone, which the error plays.
  await view.go(DOWN, DOWN, DOWN, ENTER, DOWN, ENTER);
  const group = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.match(row(group, "Sad trombone"), /Sad trombone\s+Error/);
  const asked = await view.go(DOWN, DOWN, ENTER);
  assert.ok(asked.join(" ").includes("Sad trombone already plays for another event. Use it here too?"), asked.join("\n"));
  assert.ok(asked.join(" ").includes("This sound already plays for Error."), asked.join("\n"));
  await view.go(DOWN, ENTER);
  assert.equal(saved().events?.complete?.tone, undefined, "No keeps the sound");
  await view.go(ENTER, ENTER);
  assert.equal(saved().events.complete.tone, "trombone");
  assert.match(row(view.shown(), "Sad trombone"), /Sad trombone\s+in use \(and Error\)/);
  await view.close();
});

test("a sound is imported from a path, named, chosen for the event and played; Your sounds removes it after asking", async () => {
  const played = join(home, "played-import.out");
  const player = join(home, "player-import.sh");
  writeFileSync(player, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(played)}\n`, { mode: 0o755 });
  writeFileSync(file, JSON.stringify({ notificationSystem: "none", soundCommand: player }));
  const { words } = await import("../copy.ts");
  const { RATE, wav } = await import("../wave.ts");
  mkdirSync(join(home, "Downloads"), { recursive: true });
  const source = join(home, "Downloads", "Door Bell.wav");
  writeFileSync(source, wav(Float64Array.from({ length: RATE / 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 880 * i) / RATE))));
  const view = await opened();
  // Pi finished, Sound to play, then Tab to what can be done: Import a sound.
  await view.go(DOWN, DOWN, DOWN, ENTER, DOWN, ENTER);
  const asked = await view.go("\t", ENTER);
  // The folder picker opens in Downloads, with the cursor on its first file.
  assert.ok(asked.join(" ").includes("Sound file to import"), asked.join("\n"));
  assert.ok(asked.join(" ").includes("~/Downloads"), asked.join("\n"));
  const named = await view.go(ENTER);
  assert.ok(named.join(" ").includes("Name of the sound. Enter keeps door-bell."), named.join("\n"));
  await view.go(ENTER);
  await until(() => view.terminal.saw("Imported door-bell."), "the notice");
  assert.equal(saved().events.complete.tone, "imported:door-bell");
  await until(() => existsSync(played) && readFileSync(played, "utf8").endsWith("/notifier-sounds/door-bell.wav"), "the sound played");
  let picked = await view.go("\t");
  for (let i = 0; i < 12 && !row(picked, "→ door-bell"); i++) picked = await view.go(DOWN);
  assert.match(row(picked, "→ door-bell") ?? "", /door-bell\s+in use/);
  assert.ok(picked.join(" ").includes(words.yourSounds.pickHelp), picked.join("\n"));
  assert.ok(!picked.join(" ").includes("Press Enter to play it."), picked.join("\n"));
  const soundFile = join(folder, "notifier-sounds/door-bell.wav");
  assert.ok(existsSync(soundFile));
  await view.go(LEFT, LEFT);
  const yours = await view.go("\t", ENTER);
  assert.match(row(yours, "door-bell"), /door-bell\s+Pi finished/);
  assert.ok(yours.join(" ").includes(words.yourSounds.soundHelp), yours.join("\n"));
  const removing = await view.go("d");
  assert.ok(removing.join(" ").includes("Pi finished then plays its own sound again."), removing.join("\n"));
  const after = await view.go(ENTER);
  assert.ok(row(after, "You have not imported any sounds yet."), after.join("\n"));
  assert.equal(saved().events.complete.tone, undefined);
  assert.equal(existsSync(soundFile), false);
  await view.close();
});

test("a file that cannot be imported says why, and nothing is saved", async () => {
  writeFileSync(file, JSON.stringify({ notificationSystem: "none", soundCommand: "/usr/bin/true" }));
  const view = await opened();
  await view.go("\t", ENTER, "\t", ENTER);
  // A path typed in the folder picker: Type a path… is its action.
  await view.go("\t", ENTER, join(home, "no-such.wav"), ENTER);
  await until(() => view.terminal.saw("There is no file at that path."), "the reason");
  assert.deepEqual(saved(), { notificationSystem: "none", soundCommand: "/usr/bin/true" });
  await view.close();
});

test("Connect your extensions says how many are not connected; one marked as not needed moves out, and back", async () => {
  let view = await opened({ commands: [fromPackage("pi-todo"), fromPackage("pi-subagents")] });
  assert.match(row(view.shown(), "Connect your extensions"), /Connect your extensions\s+2 not connected/);
  const page = await view.go(DOWN, ENTER);
  assert.ok(row(page, "Not connected"), page.join("\n"));
  assert.ok(row(page, "pi-subagents") && row(page, "pi-todo"), page.join("\n"));
  const asked = await view.go(...Array(SHIPPED + 1).fill(DOWN), ENTER);
  assert.ok(asked.join(" ").includes("How do you want to connect pi-todo?"), asked.join("\n"));
  const after = await view.go(DOWN, DOWN, ENTER);
  assert.match(row(after, "pi-todo"), /pi-todo\s+not needed/, after.join("\n"));
  assert.ok(row(after, "Not needed"));
  assert.deepEqual(readLocalFile().notNeeded, ["pi-todo"]);
  assert.match(row(await view.go(ESC), "Connect your extensions"), /Connect your extensions\s+1 not connected/);
  await view.close();
  view = await opened({ commands: [fromPackage("pi-todo"), fromPackage("pi-subagents")] });
  const back = await view.go(DOWN, ENTER, ...Array(SHIPPED + 1).fill(DOWN), ENTER);
  assert.ok(back.join(" ").includes("Move this extension back to Not connected"), back.join("\n"));
  await view.go(DOWN, DOWN, ENTER);
  assert.deepEqual(readLocalFile().notNeeded, []);
  assert.match(row(await view.go(ESC), "Connect your extensions"), /Connect your extensions\s+2 not connected/);
  await view.close();
  // Every extension with an adapter.
  view = await opened({ commands: [fromPackage("permissions")] });
  assert.match(row(view.shown(), "Connect your extensions"), /Connect your extensions\s+all connected/);
  assert.ok(row(await view.go(DOWN, ENTER), "Every extension listed here is connected."));
  await view.close();
  // One connected and one not needed: neither reads as all connected.
  view = await opened({ commands: [fromPackage("permissions"), fromPackage("pi-todo")] });
  await view.go(DOWN, ENTER, ...Array(SHIPPED).fill(DOWN), ENTER, DOWN, DOWN, ENTER);
  const both = await view.go(ESC);
  assert.match(row(both, "Connect your extensions"), new RegExp(`Connect your extensions\\s+${SHIPPED} connected, 1 not needed`));
  assert.ok(row(await view.go(ENTER), "Every extension listed here is connected or marked as not needed."));
  await view.close();
  // Only one, not needed.
  view = await opened({ commands: [fromPackage("pi-todo")], pack: false });
  assert.match(row(view.shown(), "Connect your extensions"), /Connect your extensions\s+1 not needed/);
  await view.close();
  // None loaded.
  view = await opened({ pack: false });
  assert.match(row(view.shown(), "Connect your extensions"), /Connect your extensions\s+no other extensions/);
  assert.ok(row(await view.go(DOWN, ENTER), "No other extension in this session has a command or a tool."));
  await view.close();
});

test("the command for Pi is put in the editor once the page is closed, with the extension's code and the adapter's file", async () => {
  const view = await opened({ commands: [fromPackage("pi-todo")] });
  await view.go(DOWN, ENTER, ...Array(SHIPPED).fill(DOWN), ENTER, ENTER);
  await ends(view.page, "the page");
  await until(() => view.terminal.editorShown, "the editor is shown");
  assert.equal(view.terminal.editor.text, `/skill:notifier Connect the extension pi-todo. Its code is in /npm/pi-todo. Save the adapter as ${join(adaptersFolder, "pi-todo.json")}.`);
  assert.deepEqual(view.terminal.ui.notices, ["The command is in the editor. Press Enter to send it."]);
});

test("Another extension takes a folder typed or dragged by hand, and asks how to connect it; a path that is not there is refused", async () => {
  const code = join(home, "ext", "my tool");
  mkdirSync(code, { recursive: true });
  const view = await opened();
  const asked = await view.go(DOWN, ENTER, "\t", ENTER);
  assert.ok(asked.join(" ").includes("Name of the extension, or the full path of its folder or file."), asked.join("\n"));
  await view.go(join(home, "nothing-here"), ENTER);
  assert.ok(view.terminal.saw("There is no folder or file at that path."), "said in the page");
  await view.go(ENTER);
  const how = await view.go(code.replaceAll(" ", "\\ "), ENTER);
  assert.ok(how.join(" ").includes("How do you want to connect my-tool?"), how.join("\n"));
  assert.ok(!how.join(" ").includes("Mark this extension as not needed"), "only a listed extension can be marked");
  await view.go(ENTER);
  await ends(view.page, "the page");
  assert.equal(view.terminal.editor.text, `/skill:notifier Connect the extension my-tool. Its code is in ${code}. Save the adapter as ${join(adaptersFolder, "my-tool.json")}.`);
});

/** The page opened by itself, with the extensions, registry and clipboard a test gives, and text already in the editor. */
async function openedWith({ extensions = [], registry, copy = async () => ({ where: "here" }), draft = "", listings = { count: 0 } } = {}) {
  const { openNotifications } = await import("../pages.ts");
  const { createRegistry } = await import("../events.ts");
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows: 40, width: 100 });
  terminal.editor.text = draft;
  const page = openNotifications({ mode: "tui", hasUI: true, ui: terminal.ui }, registry ?? createRegistry(), { extensions: () => { listings.count++; return extensions; }, copy });
  await settled();
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return terminal.shown().map(strip); };
  return { terminal, page, go };
}

test("the prompt for another agent is copied; when the clipboard fails, it goes in the editor, and the text itself when the editor holds yours", async () => {
  const { SKILL_FILE } = await import("../connect.ts");
  const todo = { name: "pi-todo", code: "/npm/pi-todo" };
  const prompt = `Read ${SKILL_FILE} and follow it. Connect the extension pi-todo. Its code is in /npm/pi-todo. Save the adapter as ${join(adaptersFolder, "pi-todo.json")}.`;
  // Copied: the page stays.
  const copied = [];
  let view = await openedWith({ extensions: [todo], copy: async (text) => { copied.push(text); return { where: "here" }; } });
  // No adapter in this registry: the cursor starts on the extension.
  await view.go(DOWN, ENTER, ENTER, DOWN, ENTER);
  assert.deepEqual(copied, [prompt]);
  assert.ok(view.terminal.saw("The prompt is copied. Paste it into your agent."), "said in the page");
  await view.go(ESC, ESC, ESC);
  await ends(view.page, "the page");
  // Not copied, or copied on the remote computer only, where the user cannot paste it from: the page closes, and the
  // editor holds the prompt.
  const fails = async () => { throw new Error("no clipboard"); };
  for (const copy of [async () => ({ where: "remote-only", why: "failed" }), fails]) {
    view = await openedWith({ extensions: [todo], copy });
    await view.go(DOWN, ENTER, ENTER, DOWN, ENTER);
    await ends(view.page, "the page");
    assert.equal(view.terminal.editor.text, prompt);
  }
  assert.deepEqual(view.terminal.ui.notices, ["The prompt was not copied. It is in the editor, so that you can copy it from there."]);
  // Not copied, and the editor holds the user's text: it stays, and the prompt is shown.
  view = await openedWith({ extensions: [todo], copy: fails, draft: "half a thought" });
  await view.go(DOWN, ENTER, ENTER, DOWN, ENTER);
  await ends(view.page, "the page");
  assert.equal(view.terminal.editor.text, "half a thought");
  assert.deepEqual(view.terminal.ui.notices, [`The text was not copied. Copy the text below.\n${prompt}`]);
});

test("the command for Pi never replaces text the user wrote in the editor: it is copied instead", async () => {
  const copied = [];
  const view = await openedWith({ extensions: [{ name: "pi-todo", code: "/npm/pi-todo" }], copy: async (text) => { copied.push(text); return { where: "here" }; }, draft: "my draft" });
  await view.go(DOWN, ENTER, ENTER, ENTER);
  await ends(view.page, "the page");
  assert.equal(view.terminal.editor.text, "my draft");
  assert.deepEqual(copied, [`/skill:notifier Connect the extension pi-todo. Its code is in /npm/pi-todo. Save the adapter as ${join(adaptersFolder, "pi-todo.json")}.`]);
  assert.deepEqual(view.terminal.ui.notices, ["Your text in the editor is kept, so the command is copied instead. Paste it into the editor when you are ready."]);
});

test("a file that cannot be used connects nothing; an adapter saved but not read yet waits for /reload, in a group of its own", async () => {
  const { createRegistry } = await import("../events.ts");
  const registry = createRegistry();
  registry.adapters.push({ name: "pi-todo", origin: "yours", file: join(adaptersFolder, "pi-todo.json"), problem: "it is not valid JSON", dropped: [] });
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "pi-new.json"), "{}");
  try {
    const view = await openedWith({ registry, extensions: [{ name: "pi-todo", code: "/npm/pi-todo" }, { name: "pi-new", code: "/npm/pi-new" }] });
    assert.match(row(view.terminal.shown().map(strip), "Connect your extensions"), /Connect your extensions\s+1 not connected, 1 waiting for \/reload, 1 cannot be used\s/, "pi-todo is not connected; pi-new is, after /reload");
    const page = await view.go(DOWN, ENTER);
    const text = page.join("\n");
    // Not under Connected: it connects nothing before /reload.
    assert.ok(!text.includes("Connected\n"), text);
    assert.ok(text.indexOf("Waiting for /reload") < text.indexOf("pi-new") && text.indexOf("pi-new") < text.indexOf("Cannot be used"), text);
    assert.match(row(page, "pi-new"), /pi-new\s+waiting for \/reload/);
    assert.ok(text.indexOf("Cannot be used") < text.lastIndexOf("pi-todo") && text.indexOf("Not connected") > text.indexOf("Cannot be used"), text);
    await view.go(ESC, ESC);
    await ends(view.page, "the page");
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
});

/**
 * A terminal-notifier of the test's own on PATH: it writes what it was given, so that no real notification is shown.
 * Each notification is one line written at once: in two writes, the next one sent could come between them, and two
 * notifications would be read as one.
 */
function fakeNotifier() {
  const bin = join(home, "bin");
  const out = join(home, "notified.out");
  mkdirSync(bin, { recursive: true });
  rmSync(out, { force: true });
  writeFileSync(join(bin, "terminal-notifier"), `#!/bin/sh\nline=$(printf '%s|' "$@")\nprintf '%s\\n' "$line" >> ${JSON.stringify(out)}\n`, { mode: 0o755 });
  const before = { PATH: process.env.PATH, TERM_PROGRAM: process.env.TERM_PROGRAM };
  process.env.PATH = `${bin}:${process.env.PATH}`;
  return {
    // Only whole lines: a line not ended yet is still being written.
    sent: () => (existsSync(out) ? readFileSync(out, "utf8").split("\n").slice(0, -1) : []),
    restore: () => { process.env.PATH = before.PATH; if (before.TERM_PROGRAM === undefined) delete process.env.TERM_PROGRAM; else process.env.TERM_PROGRAM = before.TERM_PROGRAM; },
  };
}

test("Desktop notifications sends a test notification: what the user answers is kept, No says where to allow it, and it can be sent again", async () => {
  const fake = fakeNotifier();
  delete process.env.TERM_PROGRAM;
  try {
    writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier" }));
    const view = await opened();
    assert.match(row(view.shown(), "Desktop notifications"), /Desktop notifications\s+not checked/);
    const asked = await view.go(DOWN, DOWN, ENTER);
    assert.ok(asked.join(" ").includes("A test notification was sent. Did you see it?"), asked.join("\n"));
    await until(() => fake.sent().length === 1, "the test notification");
    assert.equal(fake.sent()[0], "-title|Test notification|-message|Notifications from Pi are shown like this.|");
    // Send it again, then Yes.
    await view.go(DOWN, DOWN, ENTER);
    await until(() => fake.sent().length === 2, "sent again");
    assert.match(row(await view.go(ENTER), "Desktop notifications"), /Desktop notifications\s+checked/);
    assert.equal(readLocalFile().checked, true);
    // Checked once, then not seen: No takes it back, and says where to allow it.
    await view.go(ENTER);
    await until(() => fake.sent().length === 3, "sent once more");
    assert.match(row(await view.go(DOWN, ENTER), "Desktop notifications"), /Desktop notifications\s+not checked/);
    assert.equal(readLocalFile().checked, false);
    const mac = process.platform === "darwin";
    assert.ok(view.terminal.saw(mac
      ? "Allow notifications from terminal-notifier in System Settings, under Notifications, then try again."
      : "Allow notifications from terminal-notifier in your system settings, then try again."), "said in the page");
    // Esc keeps what was there.
    await view.go(ENTER);
    await until(() => fake.sent().length === 4, "sent for Esc");
    await view.go(ESC);
    assert.equal(readLocalFile().checked, false);
    assert.deepEqual(saved(), { notificationSystem: "terminal-notifier" }, "the settings file is not changed");
    await view.close();
  } finally { fake.restore(); }
});

/** A terminal's own notifications (OSC 777), written to the terminal while `act` runs, instead of to the test's output. */
async function ghosttyWrites(act) {
  const written = [];
  const write = process.stdout.write;
  process.stdout.write = function (chunk, ...rest) { if (String(chunk).startsWith("\x1b]777;")) { written.push(String(chunk)); return true; } return write.call(this, chunk, ...rest); };
  try { await act(written); } finally { process.stdout.write = write; }
  return written;
}

test("Desktop notifications in Ghostty offers Ghostty once on this computer; keeping the current system only when it can send", async () => {
  const fake = fakeNotifier();
  process.env.TERM_PROGRAM = "ghostty";
  try {
    writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier" }));
    let view = await opened();
    const asked = await view.go(DOWN, DOWN, ENTER);
    assert.ok(asked.join(" ").includes("This terminal is Ghostty. Send desktop notifications through Ghostty?"), asked.join("\n"));
    assert.ok(asked.join(" ").includes("Keep the current app for notifications"), asked.join("\n"));
    // Esc: nothing is kept, and it is asked again.
    await view.go(ESC);
    assert.equal(existsSync(local), false);
    assert.ok((await view.go(ENTER)).join(" ").includes("Send desktop notifications through Ghostty?"));
    // Keep: the test goes through the current system, and the question is not asked again.
    await view.go(DOWN, ENTER);
    await until(() => fake.sent().length === 1, "the test notification");
    assert.deepEqual(readLocalFile().terminalsAsked, ["ghostty"]);
    await view.go(ESC);
    assert.ok((await view.go(ENTER)).join(" ").includes("A test notification was sent. Did you see it?"), "not asked again");
    await until(() => fake.sent().length === 2, "sent without the question");
    await view.go(ESC);
    await view.close();
    // Desktop notifications turned off: keeping that is offered, and then nothing is sent, and the question is not asked again.
    rmSync(local, { force: true });
    writeFileSync(file, JSON.stringify({ notificationSystem: "none" }));
    view = await opened();
    const off = await view.go(DOWN, DOWN, ENTER);
    assert.ok(off.join(" ").includes("Keep the current app for notifications"), off.join("\n"));
    await view.go(DOWN, ENTER);
    assert.ok(view.terminal.saw(/Desktop notifications are off because notificationSystem is none/));
    assert.deepEqual(readLocalFile().terminalsAsked, ["ghostty"]);
    assert.match(row(view.shown(), "Desktop notifications"), /Desktop notifications\s+off/);
    await view.close();
    // A system that cannot send here (auto, off macOS): only Ghostty is offered; Use Ghostty saves it, and the test is
    // Ghostty's own notification.
    rmSync(local, { force: true });
    writeFileSync(file, JSON.stringify({ notificationSystem: "auto" }));
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "linux" });
    try {
      view = await opened();
      assert.match(row(view.shown(), "Desktop notifications"), /Desktop notifications\s+not checked/);
      const only = await view.go(DOWN, DOWN, ENTER);
      assert.ok(!only.join(" ").includes("Keep the current app for notifications"), only.join("\n"));
      const written = await ghosttyWrites(() => view.go(ENTER));
      assert.equal(saved().notificationSystem, "ghostty");
      assert.deepEqual(written, ["\x1b]777;notify;Test notification;Notifications from Pi are shown like this.\x07"]);
      await view.go(ESC);
      await view.close();
    } finally { Object.defineProperty(process, "platform", platform); }
    // Use Ghostty, but the settings file cannot be saved: nothing is sent through the old system.
    rmSync(local, { force: true });
    writeFileSync(file, "{");
    view = await opened();
    const before = fake.sent().length;
    const none = await ghosttyWrites(() => view.go(DOWN, DOWN, ENTER, ENTER));
    assert.deepEqual(none, []);
    assert.ok(view.terminal.saw(/The change was not saved/));
    assert.equal(fake.sent().length, before);
    assert.equal(existsSync(local), false, "the question counts as unanswered");
    await view.close();
    // Not Ghostty, and no system: nothing to test.
    delete process.env.TERM_PROGRAM;
    writeFileSync(file, JSON.stringify({ notificationSystem: "none" }));
    view = await opened();
    assert.match(row(view.shown(), "Desktop notifications"), /Desktop notifications\s+off/);
    await view.go(DOWN, DOWN, ENTER);
    assert.ok(view.terminal.saw(/Desktop notifications are off because notificationSystem is none/));
    await view.close();
  } finally { fake.restore(); }
});

test("Desktop notifications in Rex offers Rex once, also after Ghostty was offered; its test waits, shown and stoppable, so that you can go to another tab first", async (t) => {
  const fake = fakeNotifier();
  process.env.TERM_PROGRAM = "rex";
  try {
    writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier" }));
    writeFileSync(local, JSON.stringify({ terminalsAsked: ["ghostty"] }));
    const view = await opened();
    const asked = await view.go(DOWN, DOWN, ENTER);
    assert.ok(asked.join(" ").includes("This terminal is Rex. Send desktop notifications through Rex?"), asked.join("\n"));
    assert.ok(asked.join(" ").includes("Use Rex (recommended)"), asked.join("\n"));
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const sent = "\x1b]777;notify;Test notification;Notifications from Pi are shown like this.\x07";
    const written = await ghosttyWrites(async (sofar) => {
      // Use Rex: saved, and the wait is shown at once, with why and how to stop it; nothing is sent before it ends.
      const wait = await view.go(ENTER);
      assert.equal(saved().notificationSystem, "rex");
      assert.deepEqual(readLocalFile().terminalsAsked, ["ghostty", "rex"]);
      const said = wait.join(" ").replace(/\s+/g, " ");
      assert.ok(said.includes("Rex does not show a notification from the tab that you are looking at. The test notification is sent in 5 seconds."), wait.join("\n"));
      assert.ok(/escape\S* stop/.test(said), wait.join("\n"));
      await stays(() => !view.shown().join(" ").includes("Did you see it?"), "no question before the wait ends");
      t.mock.timers.tick(4999);
      await settled();
      assert.deepEqual(sofar, [], "nothing sent a moment before");
      t.mock.timers.tick(1);
      await until(() => sofar.length === 1, "sent once the wait ends");
      await until(() => view.shown().join(" ").includes("A test notification was sent. Did you see it?"), "the question after the wait");
    });
    assert.deepEqual(written, [sent]);
    assert.equal(fake.sent().length, 0, "not through the old system");
    // Sent again, then stopped with Esc while it waits: nothing is sent, even once the time has passed.
    const stopped = await ghosttyWrites(async () => {
      await view.go(DOWN, DOWN, ENTER);
      await view.go(ESC);
      t.mock.timers.tick(5000);
      await settled();
    });
    assert.deepEqual(stopped, []);
    assert.ok(!view.shown().join(" ").includes("Did you see it?"), view.shown().join("\n"));
    // Not seen: where to turn it on in Rex.
    await ghosttyWrites(async () => {
      await view.go(ENTER);
      t.mock.timers.tick(5000);
      await until(() => view.shown().join(" ").includes("Did you see it?"), "the question");
      await view.go(DOWN, ENTER);
    });
    assert.ok(view.terminal.saw("Open Settings in Rex, then Notifications, and turn on Terminal notifications. Allow notifications from Rex in System Settings too, then try again."));
    t.mock.timers.reset();
    await view.close();
  } finally { fake.restore(); delete process.env.TERM_PROGRAM; }
});

test("set to one terminal and used in the other, Desktop notifications asks nothing and names the terminal in use: in Rex its test still waits, in Ghostty it does not; where the terminal cannot be told, the setting names it; in another terminal Rex is not waited for", async (t) => {
  const sent = "\x1b]777;notify;Test notification;Notifications from Pi are shown like this.\x07";
  try {
    // Set to Ghostty, used in Rex: no question, the setting stays, and the test waits for you to go to another tab.
    process.env.TERM_PROGRAM = "rex";
    writeFileSync(file, JSON.stringify({ notificationSystem: "ghostty" }));
    let view = await opened();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const inRex = await ghosttyWrites(async (sofar) => {
      const wait = await view.go(DOWN, DOWN, ENTER);
      assert.ok(!wait.join(" ").includes("Send desktop notifications through"), wait.join("\n"));
      assert.ok(wait.join(" ").replace(/\s+/g, " ").includes("The test notification is sent in 5 seconds."), wait.join("\n"));
      assert.deepEqual(sofar, []);
      t.mock.timers.tick(5000);
      await until(() => view.shown().join(" ").includes("Did you see it?"), "the question after the wait");
    });
    assert.deepEqual(inRex, [sent]);
    assert.equal(saved().notificationSystem, "ghostty");
    // Not seen: where to turn them on in Rex, the terminal that showed it.
    await view.go(DOWN, ENTER);
    assert.ok(view.terminal.saw("Open Settings in Rex, then Notifications, and turn on Terminal notifications. Allow notifications from Rex in System Settings too, then try again."));
    t.mock.timers.reset();
    await view.close();
    // Set to Rex, used in Ghostty: no question and no wait.
    process.env.TERM_PROGRAM = "ghostty";
    writeFileSync(file, JSON.stringify({ notificationSystem: "rex" }));
    rmSync(local, { force: true });
    view = await opened();
    const inGhostty = await ghosttyWrites(async () => {
      const asked = await view.go(DOWN, DOWN, ENTER);
      assert.ok(asked.join(" ").includes("A test notification was sent. Did you see it?"), asked.join("\n"));
    });
    assert.deepEqual(inGhostty, [sent]);
    assert.equal(saved().notificationSystem, "rex");
    // Not seen: Ghostty is named, not Rex.
    await view.go(DOWN, ENTER);
    assert.ok(view.terminal.saw("Allow notifications from Ghostty in System Settings, under Notifications, then try again.") || view.terminal.saw("Allow notifications from Ghostty in your system settings, then try again."));
    await view.close();
    // Set to Rex where the terminal cannot be told (over SSH, in tmux): the setting names it, so its wait and its help.
    delete process.env.TERM_PROGRAM;
    rmSync(local, { force: true });
    view = await opened();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await ghosttyWrites(async () => {
      const wait = await view.go(DOWN, DOWN, ENTER);
      assert.ok(wait.join(" ").replace(/\s+/g, " ").includes("The test notification is sent in 5 seconds."), wait.join("\n"));
      t.mock.timers.tick(5000);
      await until(() => view.shown().join(" ").includes("Did you see it?"), "the question after the wait");
      await view.go(DOWN, ENTER);
    });
    assert.ok(view.terminal.saw("Open Settings in Rex, then Notifications, and turn on Terminal notifications. Allow notifications from Rex in System Settings too, then try again."));
    t.mock.timers.reset();
    await view.close();
    // Set to Rex, used in another terminal that says its name: no wait for Rex there.
    process.env.TERM_PROGRAM = "iTerm.app";
    rmSync(local, { force: true });
    view = await opened();
    await ghosttyWrites(async () => {
      const asked = await view.go(DOWN, DOWN, ENTER);
      assert.ok(asked.join(" ").includes("A test notification was sent. Did you see it?"), asked.join("\n"));
    });
    await view.go(ESC);
    await view.close();
  } finally { delete process.env.TERM_PROGRAM; }
});

test("the first time an adapter of yours matches an event, a notice says it works; once on this computer, and not for one that comes with the extension", async () => {
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "todo.json"), JSON.stringify({ v: 1, source: "todo", events: [{ id: "todo.done", name: "Tasks done", when: "the tasks are done", on: "todo:done" }] }));
  // Nothing is sent: the notice does not depend on it.
  writeFileSync(file, JSON.stringify({ enabled: false }));
  try {
    const run = () => {
      const handlers = new Map();
      const bus = new Map();
      const notices = [];
      extension({ on: (name, handler) => handlers.set(name, handler), getCommands: () => [ofPack("permissions")], events: { on: (channel, handler) => bus.set(channel, handler), emit() {} }, registerCommand() {} });
      handlers.get("session_start")({}, { hasUI: true, ui: { notify: (message) => notices.push(message) } });
      return { bus, notices };
    };
    let session = run();
    session.bus.get("permissions:question")({ v: 1, kind: "tool", tool: "x" });
    session.bus.get("todo:done")({});
    // Told once in this session: the file is not read again, even when it is gone.
    rmSync(local, { force: true });
    session.bus.get("todo:done")({});
    assert.equal(existsSync(local), false);
    writeFileSync(local, JSON.stringify({ v: 1, announced: ["todo"] }));
    assert.deepEqual(session.notices, ['Your adapter for todo works. It received the event "Tasks done".']);
    assert.deepEqual(readLocalFile().announced, ["todo"]);
    session = run();
    session.bus.get("todo:done")({});
    assert.deepEqual(session.notices, []);
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
});

test("an extension can be connected by an adapter of yours with another name; it counts as connected, and can be moved back", async () => {
  const { createRegistry } = await import("../events.ts");
  const registry = createRegistry();
  registry.adapters.push({ name: "todo", origin: "yours", file: join(adaptersFolder, "todo.json"), dropped: [] });
  const listings = { count: 0 };
  const view = await openedWith({ registry, extensions: [{ name: "pi-todo", code: "/npm/pi-todo" }], listings });
  assert.match(row(view.terminal.shown().map(strip), "Connect your extensions"), /Connect your extensions\s+1 not connected/);
  // Not connected: pi-todo; at the end, the adapter todo, whose name no loaded extension has.
  const first = await view.go(DOWN, ENTER);
  assert.match(first.find((line) => /^\s*(→\s*)?todo\s/.test(line)) ?? "", /todo\s+yours, extension not found/, first.join("\n"));
  const asked = await view.go(ENTER);
  assert.ok(asked.join(" ").includes("Use your adapter todo for this extension"), asked.join("\n"));
  const page = await view.go(DOWN, DOWN, ENTER);
  assert.match(row(page, "pi-todo"), /pi-todo\s+by your adapter todo/, page.join("\n"));
  assert.deepEqual(readLocalFile().sameAs, { "pi-todo": "todo" });
  assert.match(row(await view.go(ESC), "Connect your extensions"), /Connect your extensions\s+all connected/);
  // Moved back.
  const back = await view.go(ENTER, DOWN, ENTER);
  assert.ok(back.join(" ").includes("Move this extension back to Not connected"), back.join("\n"));
  assert.ok(!back.join(" ").includes("Use your adapter"), "offered only for one not connected");
  await view.go(DOWN, DOWN, ENTER);
  assert.deepEqual(readLocalFile().sameAs, {});
  assert.match(row(await view.go(ESC), "Connect your extensions"), /Connect your extensions\s+1 not connected/);
  await view.go(ESC);
  await ends(view.page, "the page");
  assert.equal(listings.count, 1, "what Pi loaded is asked once while the page is open");
});

/**
 * The extension as Pi runs it, with its handlers: `finish` makes Pi finish a run, and `open` opens /notifier. `loaded`:
 * the commands of the extensions this session loaded.
 */
async function session({ loaded = PACK } = {}) {
  try { initTheme(); } catch { /* already */ }
  const handlers = new Map();
  const bus = new Map();
  let command;
  extension({ on: (name, handler) => handlers.set(name, handler), getCommands: () => loaded, getAllTools: () => [], events: { on: (channel, handler) => bus.set(channel, handler), emit() {} }, registerCommand: (_name, options) => { command = options; } });
  const terminal = piScreen({ rows: 40, width: 100 });
  handlers.get("session_start")({}, { hasUI: true, ui: terminal.ui });
  const finish = () => { handlers.get("agent_start")({}); handlers.get("agent_end")({}); handlers.get("agent_settled")({}); };
  const open = async () => {
    let closed = false;
    const page = command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui }).finally(() => { closed = true; });
    await settled();
    const shown = () => terminal.shown().map(strip);
    const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
    const close = async () => { for (let i = 0; i < 5 && !closed; i++) { terminal.press(ESC); await settled(); } await ends(page, "the page"); };
    return { shown, go, close };
  };
  return { bus, finish, open, terminal };
}

test("a settings file that is not JSON, a link to nothing, or values that are not valid: the page says so above everything, and how to fix it", async () => {
  writeFileSync(file, "{ not json");
  let view = await opened();
  assert.match(view.shown().join(" ").replace(/\s+/g, " "), /notifier\.json is not valid JSON, so the default settings are used\. Fix the file to use the settings in it again\./);
  await view.close();
  rmSync(file);
  symlinkSync(join(home, "gone/notifier.json"), file);
  try {
    view = await opened();
    assert.ok(view.shown().join(" ").replace(/\s+/g, " ").includes("notifier.json is a link to a file that does not exist, so the default settings are used. Fix the link to use the settings again."), view.shown().join("\n"));
    await view.close();
  } finally { rmSync(file, { force: true }); }
  writeFileSync(file, JSON.stringify({ notificationSystem: "notify-send", enabled: "yes", events: { complete: { tone: "nope-not-a-sound" } } }));
  view = await opened();
  const said = view.shown().join(" ").replace(/\s+/g, " ");
  assert.match(said, /Some values in .*notifier\.json are not valid, so the default values are used for them \(enabled, notificationSystem and events\.complete\.tone\)\./, said);
  await view.close();
  // A file that is fine says nothing.
  writeFileSync(file, JSON.stringify({ enabled: true }));
  view = await opened();
  assert.ok(!view.shown().join(" ").includes("default"), view.shown().join("\n"));
  await view.close();
});

test("a desktop notification, sound or command that did not start is said on the page, with its program, until it works again", async () => {
  const bin = join(home, "empty-bin");
  mkdirSync(bin, { recursive: true });
  const before = process.env.PATH;
  process.env.PATH = bin;
  writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier", soundCommand: join(home, "no-player"), command: { enabled: true, path: join(home, "no-command") }, events: { complete: { command: true } } }));
  try {
    const pi = session();
    const run = await pi;
    run.finish();
    await until(async () => {
      const view = await run.open();
      const text = view.shown().join(" ").replace(/\s+/g, " ");
      await view.close();
      return text.includes("was not shown because terminal-notifier did not start") && text.includes("did not play because") && text.includes("Check command.path");
    }, "the three failures on the page");
    // The sound works again: its line goes, the others stay.
    writeFileSync(join(bin, "player"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier", soundCommand: join(bin, "player"), command: { enabled: true, path: join(home, "no-command") }, events: { complete: { command: true } } }));
    run.finish();
    await until(async () => {
      const view = await run.open();
      const text = view.shown().join(" ").replace(/\s+/g, " ");
      await view.close();
      return !text.includes("did not play because") && text.includes("terminal-notifier did not start");
    }, "the sound's line gone");
  } finally { process.env.PATH = before; }
});

test("an adapter whose extension sends events without the fields it reads says they are not recognized, until one with them comes; other messages after that do not", async () => {
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "todo.json"), JSON.stringify({ v: 1, source: "todo", events: [{ id: "todo.done", name: "Tasks done", when: "the tasks are done", on: "todo:changed", match: { left: 0 } }] }));
  writeFileSync(file, JSON.stringify({ enabled: false }));
  const todoRow = (page) => page.find((line) => /^\s*(→\s*)?todo\s/.test(line)) ?? "";
  const connectPage = async (run) => { const view = await run.open(); const page = await view.go(DOWN, ENTER); await view.close(); return page; };
  try {
    // The extension sends another form than the adapter reads: told on its row.
    let run = await session({ loaded: [...PACK, ofPack("todo")] });
    run.bus.get("todo:changed")({ remaining: 0 });
    assert.match(todoRow(await connectPage(run)), /todo\s+yours, not recognized since \d/);
    // One of the form it reads comes: the adapter works, and the row says so.
    run.bus.get("todo:changed")({ left: 2 });
    assert.match(todoRow(await connectPage(run)), /todo\s+yours, last heard \d/);
    // Another message on the same event after that is not taken for a change of the extension.
    run.bus.get("todo:changed")({ phase: "sorting" });
    assert.match(todoRow(await connectPage(run)), /todo\s+yours, last heard \d/);
    // Tasks left: the field is there, so the adapter knows the event, though it sends nothing.
    run = await session({ loaded: [...PACK, ofPack("todo")] });
    run.bus.get("todo:changed")({ left: 3 });
    assert.match(todoRow(await connectPage(run)), /todo\s+yours, last heard \d/);
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
});

test("an extension of the pack installed alone, named after its package, is the one its adapter is for; Pi that cannot list extensions calls none missing", async () => {
  // npm:pi-lot-pack-permissions holds extensions/permissions: Pi names it after the package.
  const base = join(home, "npm/pi-lot-pack-permissions");
  const entry = join(base, "extensions/permissions/index.ts");
  mkdirSync(join(entry, ".."), { recursive: true });
  writeFileSync(entry, "");
  writeFileSync(join(entry, "../notifier-adapter.json"), readFileSync(new URL("../../permissions/notifier-adapter.json", import.meta.url)));
  const alone = { name: "permissions-command", source: "extension", sourceInfo: { path: entry, source: "npm:pi-lot-pack-permissions", origin: "package", baseDir: base } };
  let view = await opened({ commands: [alone], pack: false });
  assert.doesNotMatch(row(view.shown(), "Permission question"), /not found/, view.shown().join("\n"));
  const page = await view.go(DOWN, ENTER);
  assert.match(page.find((line) => /^\s*(→\s*)?permissions\s/.test(line)) ?? "", /comes with the extension, nothing heard yet/, page.join("\n"));
  assert.equal(page.find((line) => /^\s*(→\s*)?pi-lot-pack-permissions\s/.test(line)), undefined, "not listed again as not connected");
  await view.close();
  const { openNotifications } = await import("../pages.ts");
  const { createRegistry } = await import("../events.ts");
  const registry = createRegistry();
  registry.adapters.push({ name: "todo", origin: "yours", file: join(adaptersFolder, "todo.json"), dropped: [] });
  registry.senders.set("subagent_complete", new Set(["todo"]));
  const terminal = piScreen({ rows: 40, width: 100 });
  const opening = openNotifications({ mode: "tui", hasUI: true, ui: terminal.ui }, registry, { extensions: () => undefined });
  await settled();
  assert.doesNotMatch(row(terminal.shown().map(strip), "Subagent finished"), /not found/);
  terminal.press(ESC); await settled();
  await ends(opening, "the page");
});

test("a channel that cannot send here is said above the switch too; one that no event uses, or the settings turned off, is not", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "linux" });
  const said = async () => { const view = await opened(); const text = view.shown().join(" ").replace(/\s+/g, " "); await view.close(); return text; };
  try {
    writeFileSync(file, JSON.stringify({}));
    let text = await said();
    assert.ok(text.includes("No program to play sounds is set for this computer."), text);
    assert.ok(text.includes("No app for desktop notifications is set for this computer."), text);
    writeFileSync(file, JSON.stringify({ notificationSystem: "none", events: Object.fromEntries(["complete", "error", "question", "permission", "subagent_complete"].map((event) => [event, { sound: false }])) }));
    text = await said();
    assert.ok(!text.includes("No program to play sounds") && !text.includes("Desktop notifications are"), text);
  } finally { Object.defineProperty(process, "platform", platform); }
});

test("an event of Pi's follows the general sound, notification and bell until it has its own, on the page too", async () => {
  const error = async (settings) => { writeFileSync(file, JSON.stringify(settings)); const view = await opened(); const said = row(view.shown(), "Error · Pi"); await view.close(); return said; };
  const here = { notificationSystem: "rex", soundCommand: "/usr/bin/true" };
  assert.match(await error(here), /Sad trombone, desktop notification/);
  assert.doesNotMatch(await error({ ...here, sound: false }), /Sad trombone/);
  assert.doesNotMatch(await error({ ...here, notification: false }), /desktop notification/);
  assert.match(await error({ ...here, sound: false, events: { error: { sound: true } } }), /Sad trombone/);
  // Changed on its page: the event's own value, and only that.
  writeFileSync(file, JSON.stringify({ ...here, sound: false }));
  const view = await opened();
  await view.go(DOWN, DOWN, DOWN, ENTER, SPACE);
  await view.close();
  assert.deepEqual(saved(), { ...here, sound: false, events: { complete: { sound: true } } });
  // With every sound off, a missing player is no trouble.
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "linux" });
  try {
    writeFileSync(file, JSON.stringify({ sound: false, notification: false }));
    const quiet = await opened();
    assert.doesNotMatch(quiet.shown().join(" "), /No program to play sounds|No app for desktop/);
    await quiet.close();
  } finally { Object.defineProperty(process, "platform", platform); }
});

test("a standard event no extension sends while your adapter cannot be used points at it", async () => {
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "permissions.json"), "{");
  try {
    const view = await opened();
    assert.match(row(view.shown(), "Permission question"), /no extension sends it/);
    const page = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
    assert.ok(page.join(" ").replace(/\s+/g, " ").includes("Your adapter permissions cannot be used, so it connects nothing."), page.join("\n"));
    await view.close();
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
});

test("a standard event that only the adapter of an extension that is not loaded sends says that the extension is not loaded", async () => {
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "pi-subagents.json"), JSON.stringify({ v: 1, source: "pi-subagents", events: [{ id: "subagent_complete", on: "subagent:async-complete" }] }));
  try {
    let view = await opened();
    assert.match(row(view.shown(), "Subagent finished"), /Subagent finished · extension\s+its extension was not found/);
    const page = await view.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
    assert.ok(page.join(" ").replace(/\s+/g, " ").includes("The adapter for pi-subagents sends this event, but no extension with that name was found in this session."), page.join("\n"));
    await view.close();
    view = await opened({ commands: [fromPackage("pi-subagents")] });
    assert.doesNotMatch(row(view.shown(), "Subagent finished"), /not found/);
    await view.close();
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
});

test("an imported sound removed outside the page: its event's row says so, and the event's own sound plays instead", async () => {
  const played = join(home, "played-missing.out");
  writeFileSync(join(home, "player"), `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(played)}\n`, { mode: 0o755 });
  writeFileSync(file, JSON.stringify({ notificationSystem: "none", soundCommand: join(home, "player"), events: { complete: { tone: "imported:gone" } } }));
  const view = await opened();
  assert.match(row(view.shown(), "Pi finished"), /Pi finished · Pi\s+gone is missing \(Kalimba plays instead\)/);
  await view.close();
  const { dispatch } = await import("../dispatch.ts");
  rmSync(played, { force: true });
  dispatch("complete", {});
  await until(() => existsSync(played) && readFileSync(played, "utf8").endsWith("/kalimba.wav"), "Kalimba played");
});

test("a user adapter used in place of the one that comes with the extension says so; a link to a folder that is not there is said, not taken for no adapters", async () => {
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "sync.json"), JSON.stringify({ v: 1, source: "sync", events: [] }));
  try {
    const view = await opened();
    const seen = [...await view.go(DOWN, ENTER)];
    for (let i = 0; i < 10; i++) seen.push(...await view.go(DOWN));
    assert.ok(seen.join(" ").replace(/\s+/g, " ").includes("It is used in place of the adapter that comes with the extension."), seen.join("\n"));
    await view.close();
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
  symlinkSync(join(home, "moved-away"), adaptersFolder);
  try {
    const view = await opened();
    assert.match(row(view.shown(), "Connect your extensions"), /1 cannot be used/, view.shown().join("\n"));
    const seen = [...await view.go(DOWN, ENTER)];
    for (let i = 0; i < 10; i++) seen.push(...await view.go(DOWN));
    assert.ok(seen.join(" ").replace(/\s+/g, " ").includes("it is a link to a folder that does not exist"), seen.join("\n"));
    await view.close();
  } finally { rmSync(adaptersFolder, { force: true }); }
});

test("messages of the protocol that are not used are counted on Connect your extensions, with where to see why", async () => {
  const view = await opened({ declared: [{ source: "todo", events: [] }], sent: [["notifier:notify", { v: 2, event: "complete" }], ["notifier:notify", { v: 1, event: "todo.never" }]] });
  const page = await view.go(DOWN, ENTER);
  assert.ok(page.join(" ").replace(/\s+/g, " ").includes("2 messages from other extensions were not used. To see why, set debug to true in"), page.join("\n"));
  await view.close();
});

test("over SSH, the page says where sounds and desktop notifications happen", async () => {
  const before = process.env.SSH_CONNECTION;
  process.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
  try {
    const view = await opened();
    assert.ok(view.shown().join(" ").replace(/\s+/g, " ").includes("Pi runs over SSH, so sounds and desktop notifications stay on the computer that runs Pi, not on your computer."), view.shown().join("\n"));
    await view.close();
  } finally { if (before === undefined) delete process.env.SSH_CONNECTION; else process.env.SSH_CONNECTION = before; }
});

test("a page that cannot open says so, and how to try again", async () => {
  let command;
  extension({ on() {}, getCommands: () => [], getAllTools: () => [], events: { on() {}, emit() {} }, registerCommand: (_name, options) => { command = options; } });
  const notices = [];
  await command.handler("", { mode: "tui", hasUI: true, ui: { custom: () => { throw new Error("no terminal"); }, notify: (message) => notices.push(message) } });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^The notifications page did not open\. Run \/notifier to try again\. To see why, set debug to true in .*notifier\.json\.$/);
});

test("a custom event of an adapter whose extension was not found says so; one its extension declared through the protocol does not", async () => {
  mkdirSync(adaptersFolder, { recursive: true });
  writeFileSync(join(adaptersFolder, "todo.json"), JSON.stringify({ v: 1, source: "todo", events: [{ id: "todo.done", name: "Tasks done", when: "the tasks are done", on: "todo:changed", match: { left: 0 } }] }));
  try {
    // Only the adapter declared it: the extension is not here.
    let view = await opened({ pack: false });
    assert.match(row(view.shown(), "todo") ?? "", /todo\s+its extension was not found/, view.shown().join("\n"));
    assert.equal(row(view.shown(), "permissions"), undefined, "an extension that is not here brings nothing to the page");
    const inside = await view.go(...Array(8).fill(DOWN), ENTER);
    assert.match(row(inside, "Tasks done") ?? "", /its extension was not found/, inside.join("\n"));
    await view.close();
    // The extension itself declared through the protocol: it ran, so it is here, even though Pi does not list it.
    view = await opened({ declared: [{ source: "todo", events: [{ id: "todo.started", name: "Tasks started", when: "the tasks start" }] }], pack: false });
    assert.doesNotMatch(row(view.shown(), "todo") ?? "", /not found|not loaded/, view.shown().join("\n"));
    const events = await view.go(...Array(8).fill(DOWN), ENTER);
    assert.match(row(events, "Tasks done") ?? "", /Tasks done\s+\S/, events.join("\n"));
    assert.doesNotMatch(row(events, "Tasks done") ?? "", /not found|not loaded/, events.join("\n"));
    assert.doesNotMatch(row(events, "Tasks started") ?? "", /not found|not loaded/, events.join("\n"));
    await view.close();
  } finally { rmSync(adaptersFolder, { recursive: true, force: true }); }
});

test("a failure is no longer said once its channel is turned off, or once it works on the page", async () => {
  const bin = join(home, "empty-bin-2");
  mkdirSync(bin, { recursive: true });
  const before = process.env.PATH;
  process.env.PATH = bin;
  writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier", soundCommand: join(home, "no-player") }));
  try {
    const run = await session();
    run.finish();
    const text = async () => { const view = await run.open(); const said = view.shown().join(" ").replace(/\s+/g, " "); await view.close(); return said; };
    await until(async () => { const said = await text(); return said.includes("terminal-notifier did not start") && said.includes("did not play because"); }, "both failures said");
    // Desktop notifications turned off in the settings: their failure goes.
    writeFileSync(file, JSON.stringify({ notificationSystem: "none", soundCommand: join(home, "no-player") }));
    let said = await text();
    assert.ok(!said.includes("terminal-notifier did not start") && said.includes("did not play because"), said);
    // The sound works when played on the page: its failure goes too.
    writeFileSync(join(bin, "player"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(file, JSON.stringify({ notificationSystem: "none", soundCommand: join(bin, "player") }));
    const view = await run.open();
    await view.go(DOWN, DOWN, DOWN, "p");
    await view.close();
    await until(async () => !(await text()).includes("did not play because"), "the sound's failure gone");
  } finally { process.env.PATH = before; }
});

test("a failure is no longer said once no event uses its channel; a test notification that is sent clears its own", async () => {
  const bin = join(home, "empty-bin-3");
  mkdirSync(bin, { recursive: true });
  const before = process.env.PATH;
  process.env.PATH = bin;
  writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier", soundCommand: join(home, "no-player") }));
  try {
    const run = await session();
    run.finish();
    const text = async () => { const view = await run.open(); const said = view.shown().join(" ").replace(/\s+/g, " "); await view.close(); return said; };
    await until(async () => { const said = await text(); return said.includes("terminal-notifier did not start") && said.includes("did not play because"); }, "both failures said");
    // Sound turned off on every event, not in the settings: its failure goes with it.
    writeFileSync(file, JSON.stringify({ notificationSystem: "terminal-notifier", soundCommand: join(home, "no-player"), events: Object.fromEntries(["complete", "error", "question", "permission", "subagent_complete"].map((event) => [event, { sound: false }])) }));
    let said = await text();
    assert.ok(!said.includes("did not play because") && said.includes("terminal-notifier did not start"), said);
    // terminal-notifier is there now: the test notification on the page is sent, and the failure goes.
    writeFileSync(join(bin, "terminal-notifier"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const view = await run.open();
    await view.go(DOWN, DOWN, ENTER);
    await view.close();
    await until(async () => !(await text()).includes("terminal-notifier did not start"), "the notification's failure gone");
  } finally { process.env.PATH = before; }
});

test("where Pi cannot list its extensions, the main row says how many are connected, never all", async () => {
  const { openNotifications } = await import("../pages.ts");
  const { createRegistry } = await import("../events.ts");
  const registry = createRegistry();
  registry.adapters.push({ name: "todo", origin: "yours", file: join(adaptersFolder, "todo.json"), dropped: [] });
  registry.heard.set("todo", Date.now());
  const terminal = piScreen({ rows: 40, width: 100 });
  const opening = openNotifications({ mode: "tui", hasUI: true, ui: terminal.ui }, registry, { extensions: () => undefined });
  await settled();
  assert.match(row(terminal.shown().map(strip), "Connect your extensions"), /Connect your extensions\s+1 connected/);
  terminal.press(ESC); await settled();
  await ends(opening, "the page");
});

test("on a terminal of 24 rows and 80 columns, notes above the switch scroll: the first is shown, the switch stays on screen", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "linux" });
  const before = process.env.SSH_CONNECTION;
  process.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
  writeFileSync(file, JSON.stringify({ enabled: true, notificationSystem: "auto", minDuration: "x", bell: "x", events: { complete: { tone: "no-such" } } }));
  try {
    const view = await opened({ rows: 24, width: 80 });
    const shown = view.shown();
    assert.ok(shown.length <= 24, `${shown.length} rows`);
    assert.ok(shown.some((line) => /All notifications/.test(line)), shown.join("\n"));
    assert.ok(shown.some((line) => /No app for desktop notifications/.test(line)) && shown.some((line) => /Lines 1–\d+ of \d+/.test(line)), shown.join("\n"));
    await view.close();
  } finally {
    Object.defineProperty(process, "platform", platform);
    if (before === undefined) delete process.env.SSH_CONNECTION; else process.env.SSH_CONNECTION = before;
  }
});
