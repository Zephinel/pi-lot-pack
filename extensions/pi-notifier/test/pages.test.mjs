// /pi-notifier's page in the real list view and the permission extension's one view, on a modelled Pi screen.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ends, settled, until } from "../../../test/support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { piScreen } from "../../../test/permissions/support/pi-screen.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

const home = temporarySync("pi-notifier-page-");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
const { default: extension } = await import("../index.ts");

const folder = join(home, "agent/pi-lot-pack");
const file = join(folder, "pi-notifier.json");
mkdirSync(folder, { recursive: true });
test.after(() => rmSync(home, { recursive: true, force: true }));
test.beforeEach(() => rmSync(file, { force: true }));

const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const SPACE = " ";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const saved = () => JSON.parse(readFileSync(file, "utf8"));
const row = (lines, name) => lines.find((line) => line.includes(name));

/** The command, run as Pi runs it. `go` presses keys and gives what is drawn after them. */
async function opened() {
  try { initTheme(); } catch { /* already */ }
  let command;
  extension({ on() {}, events: { on() {} }, registerCommand: (_name, options) => { command = options; } });
  const terminal = piScreen({ rows: 40, width: 100 });
  let closed = false;
  const page = command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui }).finally(() => { closed = true; });
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  const close = async () => { for (let i = 0; i < 4 && !closed; i++) { terminal.press(ESC); await settled(); } await ends(page, "the page"); await until(() => terminal.editorShown, "the view closed"); };
  return { go, shown, close, terminal };
}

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

test("an event's sound is chosen from every sound, those made for it first; choosing one saves it and plays it", async () => {
  // A sound command of the test's own, so that choosing plays nothing aloud and says what it would play.
  const played = join(home, "played.out");
  const player = join(home, "player.sh");
  writeFileSync(player, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(played)}\n`);
  chmodSync(player, 0o755);
  // A name that is no sound is left out, and the event plays its default.
  writeFileSync(file, JSON.stringify({ soundCommand: player, events: { complete: { tone: "nothing" } } }));
  const { go, close } = await opened();
  const page = await go(DOWN, ENTER);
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
  assert.match(row(await go(ESC), "Permission question"), /Permission question\s+Knock in use/);
  assert.match(row(await go(ESC), "Sound to play"), /Sound to play\s+Knock/);
  await close();
});

test("an event's page turns one channel for that event only, and its row shows what is on", async () => {
  const { go, shown, close, terminal } = await opened();
  assert.match(row(shown(), "Pi finished"), /sound, desktop notification/);
  const page = await go(DOWN, ENTER);
  assert.ok(row(page, "How should you be notified when Pi finishes?"), page.join("\n"));
  assert.match(row(page, "Sound"), /Sound\s+on/);
  assert.match(row(page, "Terminal bell"), /Terminal bell\s+off/);
  assert.ok(row(page, "Plays a sound for this event."), "the help of the row with the cursor");
  assert.match(row(await go(SPACE), "Sound"), /Sound\s+off/);
  assert.deepEqual(saved().events, { complete: { sound: false } });
  const main = await go(ESC);
  assert.match(row(main, "Pi finished"), /Pi finished\s+desktop notification/);
  assert.match(row(main, "Error"), /sound, desktop notification/);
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
  assert.match(row(view.shown(), "Error"), /Error\s+off/);
  await view.close();
  writeFileSync(file, JSON.stringify({ command: { enabled: true, path: "/bin/true" }, events: { error: { sound: false, notification: false, bell: false, command: true } } }));
  view = await opened();
  assert.match(row(view.shown(), "Error"), /Error\s+command/);
  const page = await view.go(DOWN, DOWN, DOWN, ENTER);
  assert.ok(row(page, "A command from the settings file also runs"), page.join("\n"));
  await view.close();
});

test("a file that cannot be read says so, and stays as it is", async () => {
  writeFileSync(file, "{ broken");
  const { go, close, terminal } = await opened();
  await go(SPACE);
  // The file is readable and writable, so no reason is said that was not checked.
  assert.equal(terminal.ui.notices.at(-1), `The change was not saved. Check ${file}, then try again.`);
  assert.equal(readFileSync(file, "utf8"), "{ broken");
  await close();
});

test("a row another window changed is not acted on", async () => {
  writeFileSync(file, JSON.stringify({ enabled: true }));
  const { go, close, terminal } = await opened();
  writeFileSync(file, JSON.stringify({ enabled: false }));
  await go(SPACE);
  assert.equal(saved().enabled, false, "still as the other window left it");
  assert.equal(terminal.ui.notices.length, 1);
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
  assert.deepEqual(notices, ["Notifications are enabled."]);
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
  for (const help of [words.allHelp, ...Object.values(words.events).map((event) => event.help)]) assert.ok(help.length <= 76, help);
});

test("a channel that can send nothing says so, and its switch is not offered", async () => {
  writeFileSync(file, JSON.stringify({ notificationSystem: "none" }));
  const { go, shown, close, terminal } = await opened();
  assert.match(row(shown(), "Pi finished"), /Pi finished\s+sound/);
  assert.doesNotMatch(row(shown(), "Pi finished"), /desktop/);
  const page = await go(DOWN, ENTER, DOWN, DOWN);
  assert.match(row(page, "Desktop notification"), /Desktop notification\s+not available/);
  await go(SPACE);
  await go(ENTER);
  assert.match(terminal.ui.notices.at(-1), /Desktop notifications are not available here/);
  assert.deepEqual(saved(), { notificationSystem: "none" });
  await close();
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
  terminal.press(DOWN); await settled(); terminal.press(ENTER); await settled();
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
