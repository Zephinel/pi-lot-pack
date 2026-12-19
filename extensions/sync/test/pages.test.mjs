// /sync in the real list view and the one view, on a modelled Pi screen: what the user does from a computer with no
// sync yet to files on a location, the question a sync asks, and the sync when Pi starts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { piScreen } from "../../../test/permissions/support/pi-screen.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";
import { ends, settled, stays, until } from "../../../test/support/time.mjs";

const home = temporarySync("sync-page-");
const agentDir = join(home, "agent");
// The folder picker starts in the home folder: this test's own, not the user's.
process.env.HOME = process.env.USERPROFILE = home;
process.env.PI_CODING_AGENT_DIR = agentDir;
const { default: extension } = await import("../index.ts");
const { fsDriver } = await import("../drivers/fs.ts");
const { addToList } = await import("./list.mjs");
const { syncAll } = await import("../service.ts");
const { holdRunLock } = await import("./lock.mjs");
const { syncSessions } = await import("../session-run.ts");
const { gitDriver } = await import("../drivers/git.ts");
const { folderOf } = await import("../sessions.ts");
const { settingsPath } = await import("../paths.ts");

const DOWN = "\x1b[B";
const UP = "\x1b[A";
const ENTER = "\r";
const ESC = "\x1b";
/** How many times the page drew its wait for the list of items. */
const reads = (view) => view.terminal.frames.filter((frame) => frame.lines.join(" ").includes("Reading the list of items")).length;
const TAB = "\t";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const row = (lines, text) => lines.find((line) => line.includes(text));
const text = (lines) => lines.join(" ").replace(/[│╭╮╰╯─]/g, " ").replace(/\s+/g, " ");
/** Whether the screen says `sentence`, wherever its lines wrap: a long path can wrap in the middle. */
const says = (lines, sentence) => text(lines).replace(/ /g, "").includes(sentence.replace(/ /g, ""));
const target = join(home, "target");
const settings = { id: "pi-settings", path: "settings.json", kind: "file", json: { mode: "omit", keys: ["deviceId"], keepLocalPackages: true } };

test.beforeEach(() => {
  for (const path of [agentDir, target]) rmSync(path, { recursive: true, force: true });
  mkdirSync(agentDir, { recursive: true });
});

/** Pi's event bus: one per Pi, shared by every extension; `sent` keeps what went on `channel`. */
function bus(channel = "sync:changed") {
  const listeners = new Map();
  const sent = [];
  return {
    sent,
    on: (name, handler) => { listeners.set(name, [...(listeners.get(name) ?? []), handler]); return () => {}; },
    emit: (name, data) => { if (name === channel) sent.push(data); for (const handler of listeners.get(name) ?? []) handler(data); },
  };
}

/** The extension as Pi loads it: its command, and what it does when a session starts. */
function loaded(events = bus()) {
  let command;
  const handlers = new Map();
  extension({ on: (event, handler) => handlers.set(event, handler), events, registerCommand: (_name, options) => { command = options; } });
  // As Pi gives it: a session whose file is not kept (none here).
  return { command, start: (event, ctx) => handlers.get("session_start")(event, { sessionManager: { getSessionFile: () => undefined }, ...ctx }) };
}

/** Adds `folder` as a folder location from the first step of /sync, as the user does. */
async function addFolder(view, folder) {
  await view.go(DOWN, ENTER, TAB, ENTER, folder, ENTER);
  await until(() => row(view.shown(), "Name"), "the folder's step");
  await view.go(TAB, ENTER);
}

/** /sync opened as Pi opens it, in `cwd`, in the session kept at `sessionFile`. */
async function opened(events, { cwd = "/work/project", sessionFile } = {}) {
  try { initTheme(); } catch { /* already */ }
  const { command } = loaded(events);
  const terminal = piScreen({ rows: 40, width: 110 });
  let closed = false;
  const page = command.handler("", { mode: "tui", hasUI: true, cwd, sessionManager: { getSessionFile: () => sessionFile }, ui: terminal.ui }).finally(() => { closed = true; });
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  const close = async () => { for (let i = 0; i < 6 && !closed; i++) { terminal.press(ESC); await settled(); } await ends(page, "the page"); await until(() => terminal.editorShown, "the view closed"); };
  return { go, shown, close, terminal };
}

test("/sync offers now and session, with what each does, and nothing once one is typed in full", () => {
  const complete = loaded().command.getArgumentCompletions;
  assert.deepEqual(complete("").map((item) => item.value), ["now", "session"]);
  for (const typed of ["n", "no"]) assert.deepEqual(complete(typed).map((item) => item.value), ["now"], typed);
  for (const typed of ["s", "sess"]) assert.deepEqual(complete(typed).map((item) => item.value), ["session"], typed);
  assert.match(complete("")[0].description, /every location now/);
  assert.match(complete("")[1].description, /this Pi session now/);
  for (const typed of ["now", "session", "x", "now "]) assert.equal(complete(typed), null, typed);
});

test("from no sync at all: /sync starts by asking where; a folder is added, Pi's settings from a template, and one sync puts the list and them there", async () => {
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ deviceId: "d", theme: "dark" }, null, 2));
  const view = await opened();
  const where = view.shown();
  assert.ok(text(where).includes("Where should Pi's settings be kept?"), where.join("\n"));
  assert.ok(row(where, "A Git repository") && row(where, "A folder on this computer") && row(where, "A network folder"), where.join("\n"));
  const folder = await view.go(DOWN, ENTER);
  assert.ok(text(folder).includes("Folder to sync with"), folder.join("\n"));
  // A folder that is not there yet is typed: Type a path… is the action under the folders. The box shows an example.
  const typing = await view.go(TAB, ENTER);
  assert.ok(text(typing).includes("Folder to sync with, new or existing (a full path, or one in ~)"), typing.join("\n"));
  assert.ok(text(typing).includes("~/Documents/Pi settings"), typing.join("\n"));
  await view.go(target, ENTER);
  await until(() => row(view.shown(), "Name"), "the folder's step");
  const details = view.shown();
  assert.match(row(details, "Folder"), /Folder\s+.*target/, details.join("\n"));
  assert.match(row(details, "Name"), /Name\s+target/, details.join("\n"));
  await view.go(TAB, ENTER);
  await until(() => text(view.shown()).includes("This location has no items yet."), "the location's page");
  // The page is drawn when it is asked for; the screen shows it on its next frame.
  await until(() => view.terminal.saw("Added target."), () => view.shown().join("\n"));
  assert.ok(!view.terminal.saw("Turn on the items"), "no item to turn on");
  // With no item, a sync or a preview has nothing to do: the actions are for adding, the keys on the first.
  const empty = view.shown();
  assert.ok(!row(empty, "Sync now") && !row(empty, "Preview changes"), empty.join("\n"));
  assert.ok(text(empty).includes("Sets of items for Pi"), empty.join("\n"));
  const templates = await view.go(ENTER);
  assert.ok(row(templates, "Agents and extensions"), templates.join("\n"));
  const pi = await view.go(ENTER);
  assert.match(row(pi, "settings.json"), /\[x\] settings\.json/);
  assert.match(row(pi, "keybindings.json"), /\[ \] keybindings\.json\s+not on this computer/);
  // b goes back to the templates, one step; nothing was added, so the list is not read again.
  const readsBefore = reads(view);
  const back = await view.go("b");
  assert.ok(row(back, "Agents and extensions"), back.join("\n"));
  assert.equal(reads(view), readsBefore, "no new reading of the list");
  await view.go(ENTER, TAB, ENTER);
  // Added: back on the templates, to add from another, with the paths said.
  await until(() => row(view.shown(), "Agents and extensions") && view.terminal.saw("Added settings.json. The next sync puts it on this location."), () => view.shown().join("\n"));
  // Kept on this computer only: nothing was written to the location.
  assert.equal(existsSync(join(target, "_sync/items.json")), false);
  await view.go("b");
  await until(() => /settings\.json\s+to add/.test(row(view.shown(), "settings.json") ?? ""), "back on the location's page with the item to add");
  // With items to add, Sync now says how many, right below the adding; the keys stay on Add from a template.
  const listed = view.shown();
  assert.ok(row(listed, "Sync now (adds 1 item)") && row(listed, "Preview changes"), listed.join("\n"));
  const at = (label) => listed.findIndex((line) => line.includes(label));
  assert.ok(at("Add a file or folder") < at("Sync now (adds 1 item)"), listed.join("\n"));
  // The preview says what the sync adds, and writes nothing.
  await view.go(DOWN, DOWN, DOWN, ENTER);
  await until(() => view.terminal.saw("1 item added on this computer goes on target's list."), () => view.shown().join("\n"));
  assert.equal(existsSync(join(target, "_sync/items.json")), false);
  await view.go("b");
  await until(() => row(view.shown(), "Sync now (adds 1 item)"), "back on the location's page");
  await view.go(UP, ENTER);
  await until(() => view.terminal.saw("Added 1 item to target.") && view.terminal.saw("Synced. Nothing changed on this computer."), "the sync's result");
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark" });
  assert.ok(existsSync(join(target, "_sync/items.json")));
  await until(() => /settings\.json\s+on/.test(row(view.shown(), "settings.json") ?? "") && row(view.shown(), "Sync now") && !row(view.shown(), "Sync now (adds"), "the item on, and Sync now back at the top");
  // Once a location is added, the first page follows: whether Pi syncs when it starts, the locations, a sync and a preview.
  const main = await view.go(ESC);
  assert.match(row(main, "Sync when Pi starts"), /Sync when Pi starts\s+on/);
  assert.ok(row(main, "target"), main.join("\n"));
  assert.ok(row(main, "Sync now") && row(main, "Preview changes"), main.join("\n"));
  await view.close();
  assert.equal(view.terminal.opened, 1, "one view from the first page to the last");
});

test("Add a file or folder… starts in the Pi folder and goes above it; the Pi folder itself is not added; what is chosen in it is added by its path there", async () => {
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "dark" }));
  mkdirSync(join(agentDir, "prompts"), { recursive: true });
  writeFileSync(join(agentDir, "prompts", "review.md"), "r");
  const view = await opened();
  await addFolder(view, target);
  await until(() => text(view.shown()).includes("This location has no items yet."), "the location's page");
  // With no item yet, the keys are on the actions: Add a file or folder is the second.
  const picker = await view.go(DOWN, ENTER);
  assert.ok(text(picker).includes("File or folder to sync Current folder: ~/agent "), picker.join("\n"));
  const up = (lines) => lines.some((line) => line.replace(/[│›→>\s]/g, "") === "..");
  assert.ok(up(picker), `.. above the Pi folder\n${picker.join("\n")}`);
  // The Pi folder itself, typed, is not added, and the notice says why; the list is not read again for it.
  const readsBeforeRefused = reads(view);
  await view.go(TAB, ENTER, agentDir, ENTER);
  await until(() => view.terminal.saw("The Pi folder itself cannot sync. Choose a file or folder in it."), "the notice");
  // The folders open again where they were: a path that was not added does not move them.
  await until(() => view.terminal.saw("The Pi folder itself cannot sync.") && text(view.shown()).includes("Current folder: ~/agent "), () => view.shown().join("\n"));
  assert.equal(reads(view), readsBeforeRefused, "no new reading of the list");
  const inside = await view.go("/", "prompts", ENTER);
  assert.ok(text(inside).includes("prompts") && row(inside, "review.md") && up(inside), inside.join("\n"));
  await view.go("/", "review", ENTER);
  // Added: the folders open again where it was, so that the next is near.
  await until(() => view.terminal.saw("Added prompts/review.md. The next sync puts it on this location.") && row(view.shown(), "review.md") && text(view.shown()).includes("prompts"), () => view.shown().join("\n"));
  // The same again, while it waits for a sync: not added twice.
  await view.go("/", "review", ENTER);
  await until(() => view.terminal.saw("This path is in another item on this location or added on this computer, or holds one."), () => view.shown().join("\n"));
  await view.go("b");
  await until(() => row(view.shown(), "review"), "the item on the location's page");
  // The cursor is back on Add a file or folder…: Esc in a folder inside the first goes to the first page at once,
  // here the location's page.
  await view.go(ENTER, "/", "prompts", ENTER);
  await until(() => row(view.shown(), "review.md"), "a folder inside the first");
  await view.go(ESC);
  await until(() => row(view.shown(), "Remove this location") && /review\.md\s+to add/.test(row(view.shown(), "review") ?? ""), () => view.shown().join("\n"));
  // Not on the location yet: removed with d at once, on this computer only, and the page is empty again.
  await view.go(TAB, "d");
  await until(() => view.terminal.saw("Removed prompts/review.md from the items to add.") && text(view.shown()).includes("This location has no items yet."), () => view.shown().join("\n"));
  assert.ok(Object.values(JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8")).targets).every((one) => one.pending === undefined));
  assert.equal(existsSync(join(target, "_sync/items.json")), false);
  await view.close();
});

test("Add a file or folder… outside the Pi folder adds it as ~/… and syncs it there; not the home folder itself, a path that holds the Pi folder or leads into it, a name not usable everywhere, or a path outside the home folder", async () => {
  mkdirSync(join(home, "notes"), { recursive: true });
  writeFileSync(join(home, "notes", "todo.md"), "t");
  writeFileSync(join(home, "notes", "a:b.md"), "t");
  mkdirSync(join(agentDir, "prompts"), { recursive: true });
  for (const link of ["pi-link", "my-prompts"]) rmSync(join(home, link), { force: true });
  symlinkSync(agentDir, join(home, "pi-link"));
  symlinkSync(join(agentDir, "prompts"), join(home, "my-prompts"));
  const view = await opened();
  await addFolder(view, target);
  await until(() => text(view.shown()).includes("This location has no items yet."), "the location's page");
  await view.go(DOWN, ENTER);
  await until(() => text(view.shown()).includes("File or folder to sync"), "the folders");
  const typed = (path) => view.go(TAB, ENTER, path, ENTER);
  await typed(home);
  await until(() => view.terminal.saw("The home folder itself cannot sync. Choose a file or folder in it."), "the home folder");
  await typed(join(home, "pi-link"));
  await until(() => view.terminal.saw("This path is inside or contains the Pi folder, including through a link."), "a folder that holds the Pi folder");
  await typed(join(home, "my-prompts"));
  await typed(join(home, "notes", "a:b.md"));
  await until(() => view.terminal.saw("This name is not usable on every computer."), "a name not usable everywhere");
  await typed("/");
  await until(() => view.terminal.saw("This path is not in your home folder or in the Pi folder."), "outside the home folder");
  // As the folders above it really are (on a Mac the temporary folder is /private/var, not /var).
  await typed(realpathSync(join(home, "notes", "todo.md")));
  await until(() => view.terminal.saw("Added ~/notes/todo.md. The next sync puts it on this location."), () => view.shown().join("\n"));
  await view.go("b");
  await until(() => row(view.shown(), "~/notes/todo.md"), "the item on the location's page");
  // Only it: none of the paths before it was added.
  assert.deepEqual(view.shown().filter((line) => /~\//.test(line)).map((line) => line.match(/~\/\S+/)[0]), ["~/notes/todo.md"]);
  // Sync now, with the item to add, is right below Add a file or folder.
  await view.go(DOWN, ENTER);
  await until(() => view.terminal.saw(/Synced\./), () => view.shown().join("\n"));
  assert.equal(readFileSync(join(target, "~/notes/todo.md"), "utf8"), "t");
  await view.close();
});

test("a folder this computer cannot write is not added, and the notice says what to check", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  mkdirSync(target, { recursive: true });
  chmodSync(target, 0o500);
  try {
    const view = await opened();
    await addFolder(view, target);
    await until(() => view.terminal.saw(/is not writable/), "the notice");
    // Closed before the check: a page left open would keep the test from ending.
    await view.close();
    assert.ok(view.terminal.saw("target is not writable. Make sure that this computer can write to the folder. The location was not added."));
  } finally { chmodSync(target, 0o700); }
});

test("a location that could not be saved is not said to be added", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  chmodSync(join(agentDir, "pi-lot-pack"), 0o500);
  try {
    const view = await opened();
    await addFolder(view, target);
    await until(() => view.terminal.saw("That setting was not saved."), "the failure");
    assert.ok(!view.terminal.saw(/\bAdded\b/), view.shown().join("\n"));
    await view.close();
  } finally { chmodSync(join(agentDir, "pi-lot-pack"), 0o755); }
});

test("closing /sync, with no sync in it, tries the sessions whose push failed again: a location there may be turned off or removed", async () => {
  const key = Symbol.for("pi-lot-pack.sync.session-pusher.v2");
  const real = globalThis[key];
  let agains = 0;
  globalThis[key] = { state: "failed", mark: () => undefined, flush: () => Promise.resolve(), watch: () => () => undefined, again: () => { agains++; } };
  try {
    const view = await opened();
    assert.equal(agains, 0);
    await view.close();
    assert.equal(agains, 1);
  } finally { globalThis[key] = real; }
});

test("a setting changed differently here and on the location is asked about, and the answer is written", async () => {
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "dark", quietStartup: false }, null, 2));
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: ["pi-settings"] } } }));
  assert.equal(await addToList(fsDriver.create({ folder: target }, { folder: home }), settings), "done");
  assert.ok(Array.isArray(await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "test" })));
  writeFileSync(join(target, "settings.json"), JSON.stringify({ theme: "light", quietStartup: false }, null, 2));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "solarized", quietStartup: true }, null, 2));
  // Also an item added here: the round before the question puts it on the list, and the result says so.
  mkdirSync(join(agentDir, "prompts"), { recursive: true });
  writeFileSync(join(agentDir, "prompts/a.md"), "a");
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: ["pi-settings"], pending: [{ id: "prompts", path: "prompts", kind: "folder" }] } } }));
  const view = await opened();
  await view.go(TAB, ENTER);
  await until(() => text(view.shown()).includes("settings.json: theme changed differently on this computer and on Home."), () => view.shown().join("\n"));
  assert.ok(row(view.shown(), "Keep the value on this computer"));
  assert.ok(row(view.shown(), "Decide later"));
  await view.go(DOWN, ENTER);
  await until(() => view.terminal.saw("Added 1 item to Home.\nSynced. 1 file changed on this computer."), () => view.terminal.lines?.() ?? view.shown().join("\n"));
  assert.deepEqual(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")), { theme: "light", quietStartup: true });
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "light", quietStartup: true });
  await view.close();
});

test("items added here: one another computer put on the list is to turn on, one it cannot take is not counted; d that cannot be saved says so; what the first round added is said after the questions", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "dark" }, null, 2));
  mkdirSync(join(agentDir, "prompts"), { recursive: true });
  writeFileSync(join(agentDir, "prompts/a.md"), "a");
  const prompts = { id: "prompts", path: "prompts", kind: "folder" };
  // On the list already, as added here; the same id with another path; and one new.
  const pending = [settings, { id: "pi-settings", path: "other.json", kind: "file" }, prompts];
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  const config = (more) => JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: [], ...more } } });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), config({ pending: pending.slice(0, 2) }));
  assert.equal(await addToList(fsDriver.create({ folder: target }, { folder: home }), settings), "done");
  const view = await opened();
  await view.go(DOWN, ENTER);
  const page = await until(() => row(view.shown(), "Remove this location") && view.shown(), () => view.shown().join("\n"));
  assert.ok(page.some((line) => /settings\.json\s+to turn on/.test(line)), page.join("\n"));
  assert.match(row(page, "other.json") ?? "", /to add/, page.join("\n"));
  // Neither goes on the list: the sync adds nothing.
  assert.ok(row(page, "Sync now") && !row(page, "adds"), page.join("\n"));
  // d on a row, with the settings that cannot be written: said, and the row stays.
  chmodSync(join(agentDir, "pi-lot-pack"), 0o500);
  try {
    await view.go(DOWN, DOWN, "d");
    await until(() => view.terminal.saw("That setting was not saved."), () => view.shown().join("\n"));
    assert.ok(!view.terminal.saw("from the items to add"), view.shown().join("\n"));
    await view.close();
  } finally { chmodSync(join(agentDir, "pi-lot-pack"), 0o755); }
});

test("a preview says which files a sync would leave out, and does not say that it changes nothing", async () => {
  writeFileSync(join(agentDir, "settings.json"), "{ not json");
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: ["pi-settings"] } } }));
  assert.equal(await addToList(fsDriver.create({ folder: target }, { folder: home }), settings), "done");
  const view = await opened();
  await view.go(TAB, DOWN, ENTER);
  await until(() => text(view.shown()).includes("What a sync changes"), "the preview");
  assert.ok(text(view.shown()).includes("settings.json on this computer is not synced because it is not valid JSON."), view.shown().join("\n"));
  assert.ok(!text(view.shown()).includes("A sync now changes nothing."));
  await view.close();
});

test("Pi syncs when it starts only in a session someone sees, and only at the start", async () => {
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "dark" }));
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: true, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: ["pi-settings"] } } }));
  assert.equal(await addToList(fsDriver.create({ folder: target }, { folder: home }), settings), "done");
  const { start } = loaded();
  const statuses = [];
  const ui = { notify() { throw new Error("a sync at the start says nothing in the chat"); }, setStatus: (key, value) => statuses.push([key, value]) };
  start({ type: "session_start", reason: "startup" }, { hasUI: false, ui });
  start({ type: "session_start", reason: "resume" }, { hasUI: true, ui });
  start({ type: "session_start", reason: "new" }, { hasUI: true, ui });
  await settled();
  assert.equal(existsSync(join(target, "settings.json")), false);
  start({ type: "session_start", reason: "startup" }, { hasUI: true, ui });
  await until(() => statuses.some(([key]) => key === "sync"), "the status after the sync");
  assert.deepEqual(statuses.filter(([key]) => key === "sync"), [["sync", undefined]]);
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark" });
});

test("without a screen, /sync says where it syncs, and /sync now syncs and says the result", async () => {
  const { command } = loaded();
  const notices = [];
  const ui = { notify: (message) => notices.push(message), setStatus() {} };
  await command.handler("", { hasUI: false, ui });
  assert.deepEqual(notices, ["There is no sync location. Open /sync to add one."]);
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: [] } } }));
  await command.handler("", { hasUI: false, ui });
  assert.equal(notices.at(-1), "This computer syncs with Home. To sync now, run /sync now.");
  await command.handler("now", { hasUI: false, ui });
  assert.equal(notices.at(-1), "Synced. Nothing changed on this computer.");
});

test("with no location, Esc on the first step leaves /sync; the next /sync starts there again", async () => {
  const view = await opened();
  assert.ok(text(view.shown()).includes("Where should Pi's settings be kept?"));
  await view.close();
  assert.equal(existsSync(join(agentDir, "pi-lot-pack/sync.json")), false, "nothing is saved");
  const again = await opened();
  assert.ok(text(again.shown()).includes("Where should Pi's settings be kept?"));
  await again.close();
});

test("a Git repository: the box shows an example, the way that works is found and saved with the repository's branch, and its page shows both", async () => {
  const remote = join(home, "remote.git");
  rmSync(remote, { recursive: true, force: true });
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  const view = await opened();
  const box = await view.go(ENTER);
  assert.ok(text(box).includes("Repository (a URL, or owner/name on GitHub)"), box.join("\n"));
  assert.ok(text(box).includes("git@github.com:your-name/pi-settings.git"), "the example is in the box");
  const details = await view.go(remote, ENTER);
  // A long value is shortened in its row, and shown whole under the list while the row is chosen.
  assert.ok(row(details, "Repository") && text(details).includes(remote), details.join("\n"));
  assert.match(row(details, "Name"), /Name\s+remote/);
  assert.match(row(details, "Branch"), /Branch\s+the repository's default/);
  // The name, typed, with its example in the box.
  const name = await view.go(DOWN, ENTER);
  assert.ok(text(name).includes("Pi settings"), name.join("\n"));
  await view.go("Home repo", ENTER, TAB, ENTER);
  await until(() => text(view.shown()).includes("This location has no items yet."), "the location's page");
  await until(() => view.terminal.saw("Added Home repo."), "the notice");
  assert.ok(!view.terminal.saw("Turn on the items"), "no item to turn on");
  const { targets } = JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8"));
  assert.deepEqual(targets["home-repo"], { type: "git", label: "Home repo", options: { url: remote, branch: "main" }, joined: [] });
  assert.ok(text(view.shown()).includes(`Repository: ${remote}`), view.shown().join("\n"));
  assert.match(row(view.shown(), "Branch"), /Branch\s+main/);
  await view.close();
});

test("a repository that this computer cannot reach as it is: the sign-in page says why, and what was made for the check goes when the user leaves", { skip: process.platform === "win32" }, async () => {
  const ssh = join(home, "refusing-ssh");
  writeFileSync(ssh, "#!/bin/sh\necho 'git@nas.test: Permission denied (publickey).' >&2\nexit 255\n", { mode: 0o755 });
  const before = process.env.GIT_SSH_COMMAND;
  process.env.GIT_SSH_COMMAND = ssh;
  try {
    const view = await opened();
    await view.go(ENTER, "git@nas.test:pi.git", ENTER, TAB, ENTER);
    await until(() => text(view.shown()).includes("How should this computer sign in to pi?"), "the sign-in page");
    const page = view.shown();
    assert.ok(text(page).includes("pi was not found, or this computer has no access to it."), page.join("\n"));
    assert.ok(row(page, "Use a key for this repository only"), page.join("\n"));
    // A server with a name takes a token over HTTPS too, also when its SSH address was typed.
    assert.ok(row(page, "Use a token"), page.join("\n"));
    assert.ok(row(page, "Try again"));
    await view.go("b");
    await until(() => text(view.shown()).includes("A Git repository") && row(view.shown(), "Branch"), "back on the repository step, with what was typed");
    assert.match(row(view.shown(), "Repository"), /git@nas\.test:pi\.git/);
    await view.close();
    assert.equal(existsSync(join(agentDir, "pi-lot-pack/sync/targets/pi")), false, "nothing is left of the check");
  } finally {
    if (before === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = before;
  }
});

/**
 * A computer whose SSH config has `names`, all for other servers; SSH signs in only as `user@name` in `lets`, to a
 * repository on this disk. `ssh` is a program of the test, so nothing reads this computer's own SSH settings.
 */
async function withSshNames(names, lets, run) {
  const remote = join(home, "by-name.git");
  rmSync(remote, { recursive: true, force: true });
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  mkdirSync(join(home, ".ssh"), { recursive: true });
  writeFileSync(join(home, ".ssh/config"), `Host ${names.join(" ")}\n  HostName proxy.test\n`);
  const bin = join(home, "ssh-bin");
  mkdirSync(bin, { recursive: true });
  const ssh = join(bin, "ssh");
  writeFileSync(ssh, `#!/bin/sh
if [ "$1" = -G ]; then echo 'hostname proxy.test'; exit; fi
for last; do :; done
case " $* " in *" ${lets} "*) exec sh -c "$last";; *" unknown "*) echo 'Host key verification failed.' >&2; exit 255;; esac
echo 'Permission denied (publickey).' >&2
exit 255
`, { mode: 0o755 });
  const before = { GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND, PATH: process.env.PATH };
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, PATH: `${bin}:${before.PATH}` });
  try { await run(remote); } finally {
    rmSync(join(home, ".ssh"), { recursive: true, force: true });
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

test("a name of the SSH config, chosen on the sign-in page, is checked and saved as the location's way; one that does not work says so and the names stay", { skip: process.platform === "win32" }, () => withSshNames(["wrong-key", "unknown", "right-key"], "git@right-key", async (remote) => {
  const view = await opened();
  await view.go(ENTER, `nas-test:${remote}`, ENTER, TAB, ENTER);
  await until(() => text(view.shown()).includes("How should this computer sign in to by-name?"), "the sign-in page");
  // Tab goes to the actions: an alias has no token, so the key is first and the names are second.
  await view.go(TAB, DOWN, ENTER);
  await until(() => row(view.shown(), "wrong-key") && row(view.shown(), "right-key"), () => view.shown().join("\n"));
  await view.go(ENTER);
  await until(() => view.terminal.saw("through wrong-key") || view.terminal.saw("wrong-key."), () => view.shown().join("\n"));
  await until(() => row(view.shown(), "right-key"), "the names are still shown");
  await view.go(DOWN, ENTER);
  await until(() => view.terminal.saw("Run ssh -T unknown once in a terminal"), () => view.shown().join("\n"));
  await until(() => row(view.shown(), "right-key"), "the names are still shown");
  await view.go(DOWN, ENTER);
  await until(() => view.terminal.saw("This computer can now read and write by-name."), () => view.shown().join("\n"));
  const file = join(agentDir, "pi-lot-pack/sync.json");
  await until(() => existsSync(file), () => view.shown().join("\n"));
  // The name alone was refused; with the user name git it was not.
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).targets["by-name"].options, { url: `git@right-key:${remote}`, branch: "main" });
  await view.close();
}));

for (const busy of [false, true]) test(`Sign in again with a name of the SSH config: ${busy ? "when the new address cannot be saved, the location keeps its address and its sign-in" : "the location gets the new address, keeps the rest, and what it signed in with before goes"}`, { skip: process.platform === "win32" }, () => withSshNames(["right-key"], "right-key", async (remote) => {
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const token = join(agentDir, "pi-lot-pack/sync/targets/by-name/secrets/token");
  const was = { type: "git", label: "by-name", options: { url: `nas-test:${remote}`, branch: "dev" }, joined: ["pi-settings"] };
  mkdirSync(join(token, ".."), { recursive: true });
  writeFileSync(token, "old");
  writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { "by-name": was } }));
  const view = await opened();
  await view.go(DOWN, ENTER);
  await until(() => row(view.shown(), "Sign in again"), () => view.shown().join("\n"));
  // The actions: Sync now, Preview changes, the two that add, Sign in again.
  await view.go(TAB, DOWN, DOWN, DOWN, DOWN, ENTER);
  await until(() => text(view.shown()).includes("How should this computer sign in to by-name?"), () => view.shown().join("\n"));
  await view.go(TAB, DOWN, ENTER);
  await until(() => row(view.shown(), "right-key"), () => view.shown().join("\n"));
  const release = busy ? await holdRunLock(agentDir) : undefined;
  await view.go(ENTER);
  await until(() => row(view.shown(), "Sign in again"), () => view.shown().join("\n"));
  const now = JSON.parse(readFileSync(file, "utf8")).targets["by-name"];
  if (busy) {
    assert.deepEqual(now, was);
    assert.equal(readFileSync(token, "utf8"), "old");
    await ends(release(), "the other sync");
  } else {
    assert.deepEqual(now, { ...was, options: { url: `right-key:${remote}`, branch: "dev" } });
    assert.equal(existsSync(token), false, "the sign-in before goes");
  }
  await view.close();
}));

test("a location whose list cannot be read now still offers a sync, to try again, and adding, which waits for a sync; a list that is not one offers no adding", async () => {
  // The location's folder is a file: its list cannot be read.
  writeFileSync(target, "not a folder");
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: [] } } }));
  const view = await opened();
  await view.go(DOWN, ENTER);
  const page = await until(() => row(view.shown(), "Remove this location") && view.shown(), () => view.shown().join("\n"));
  assert.ok(row(page, "Sync now") && row(page, "Preview changes"), page.join("\n"));
  assert.ok(row(page, "Add from a template") && !text(page).includes("has no items yet"), page.join("\n"));
  await view.close();
  // A list that is there but is not a list of items: an item added could not go on it.
  rmSync(target, { force: true });
  mkdirSync(join(target, "_sync"), { recursive: true });
  writeFileSync(join(target, "_sync/items.json"), "not a list");
  const again = await opened();
  await again.go(DOWN, ENTER);
  const broken = await until(() => row(again.shown(), "Remove this location") && again.shown(), () => again.shown().join("\n"));
  assert.ok(!row(broken, "Add from a template") && !row(broken, "Add a file or folder"), broken.join("\n"));
  await again.close();
});

test("a second computer that adds a location with items on it: they are turned on, except what runs as code and what is outside the Pi folder", async () => {
  mkdirSync(target, { recursive: true });
  const backend = fsDriver.create({ folder: target }, { folder: home });
  assert.equal(await addToList(backend, [settings, { id: "pi-extensions", path: "extensions", kind: "folder", include: ["*.ts"] }, { id: "zshrc", path: "~/.zshrc", kind: "file" }]), "done");
  const view = await opened();
  await addFolder(view, target);
  await until(() => row(view.shown(), "extensions"), "the location's page");
  await until(() => view.terminal.saw("Added target. Turned on 1 item already on target. 1 item on target runs as code and stays off. 1 item on target is outside the Pi folder and stays off. Turn them on only if you trust every computer that syncs target."), () => view.shown().join("\n"));
  assert.match(row(view.shown(), "settings.json"), /settings\.json\s+on/);
  assert.match(row(view.shown(), "extensions"), /extensions\s+off/);
  assert.match(row(view.shown(), "~/.zshrc"), /~\/\.zshrc\s+off/);
  await view.close();
});

test("a Git location's branch is changed on its page: its items stay, and what this computer remembered of the old branch goes", async () => {
  const remote = join(home, "remote.git");
  rmSync(remote, { recursive: true, force: true });
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  mkdirSync(join(agentDir, "pi-lot-pack/sync"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "git", label: "Home", options: { url: remote, branch: "main" }, joined: ["pi-settings"] } } }));
  writeFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), JSON.stringify({ v: 1, targets: { home: { "settings.json": { hash: "h", rev: "r", item: "pi-settings" } } } }));
  const view = await opened();
  // The location is the row under Sync when Pi starts; on its page the keys start on Branch, its first row to change.
  await view.go(DOWN, ENTER);
  await until(() => row(view.shown(), "Branch"), "the location's page");
  const box = await view.go(ENTER);
  assert.ok(text(box).includes("main"), "the example is in the box");
  await view.go("dev", ENTER);
  await until(() => view.terminal.saw("This computer now syncs with the branch dev. The first sync with it compares both sides again."), "the notice");
  const { targets } = JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8"));
  assert.deepEqual(targets.home, { type: "git", label: "Home", options: { url: remote, branch: "dev" }, joined: ["pi-settings"] });
  assert.equal(JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), "utf8")).targets.home, undefined);
  await view.close();
});

test("a token for a server other than GitHub: its user name, then the token, each box with an example, the token as dots; a token that does not work is not kept", { skip: process.platform === "win32" }, async () => {
  const ssh = join(home, "refusing-ssh");
  writeFileSync(ssh, "#!/bin/sh\necho 'Permission denied (publickey).' >&2\nexit 255\n", { mode: 0o755 });
  // HTTPS goes to a port where nothing listens: no request leaves this computer.
  const names = ["GIT_SSH_COMMAND", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9" });
  delete process.env.NO_PROXY; delete process.env.no_proxy;
  try {
    const view = await opened();
    await view.go(ENTER, "https://git.example.test/team/pi.git", ENTER, TAB, ENTER);
    await until(() => text(view.shown()).includes("How should this computer sign in to pi?"), "the sign-in page");
    assert.ok(row(view.shown(), "Use a token"), view.shown().join("\n"));
    await view.go(TAB, ENTER);
    await until(() => text(view.shown()).includes("create a token that can read and write this repository"), "the token's steps");
    assert.ok(text(view.shown()).includes("On GitLab, type oauth2 as the user name."), view.shown().join("\n"));
    const user = await view.go(TAB, ENTER);
    assert.ok(text(user).includes("User name on git.example.test") && text(user).includes("your-name"), user.join("\n"));
    const token = await view.go("oauth2", ENTER);
    assert.ok(text(token).includes("Token") && text(token).includes("github_pat_11ABCDEFG0123456789_example"), token.join("\n"));
    // The token is shown as dots as it is pasted.
    const pasted = await view.go("glpat-SECRET");
    assert.ok(!text(pasted).includes("glpat-SECRET") && text(pasted).includes("••••••••••••"), pasted.join("\n"));
    await view.go(ENTER);
    // The notice says what to do on this page: the token is pasted again here.
    await until(() => view.terminal.saw("pi could not be reached. Check the network connection, then paste the token again."), "the notice");
    assert.equal(existsSync(join(agentDir, "pi-lot-pack/sync/targets/pi/secrets/token")), false, "the token that did not work is not kept");
    assert.ok(!view.terminal.ui.notices.some((notice) => notice.includes("SECRET")), "the token is in no notice");
    await view.close();
    assert.equal(existsSync(join(agentDir, "pi-lot-pack/sync/targets/pi")), false);
  } finally {
    for (const name of names) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
  }
});

test("Esc from a step back to the first one, and the same kind again: what was typed is still there", async () => {
  const view = await opened();
  await view.go(ENTER, "git@nas.test:pi.git", ENTER);
  await until(() => row(view.shown(), "Branch"), "the repository's step");
  await view.go(DOWN, ENTER, "NAS settings", ENTER);
  await view.go(ESC);
  await until(() => text(view.shown()).includes("Where should Pi's settings be kept?"), "the first step");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Branch"), "the repository's step, without asking again");
  assert.match(row(view.shown(), "Repository"), /git@nas\.test:pi\.git/);
  assert.match(row(view.shown(), "Name"), /NAS settings/);
  await view.close();
});

/** A Git location, Home, and a zsh with settings of the test's own; Pi's sessions here: `sizes` in bytes, the first from `cwd`. */
function sessionsWorld(sizes, { cwd = "/work/project", at: cwdAt = 0, unreadable = -1 } = {}) {
  const remote = join(home, "remote.git");
  rmSync(remote, { recursive: true, force: true });
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "git", label: "Home", options: { url: remote, branch: "main" }, joined: [] } } }));
  for (const [at, size] of sizes.entries()) {
    const id = `01a2c0de-0000-7000-8000-00000000000${at}`;
    const folder = join(agentDir, "sessions", `--work-p${at}--`);
    mkdirSync(folder, { recursive: true });
    const header = at === unreadable ? JSON.stringify({ type: "session", version: 3, id, cwd: 5 }) : JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-12-01T00:00:00.000Z", cwd: at === cwdAt ? cwd : `/work/p${at}` });
    writeFileSync(join(folder, `2026-12-01T00-00-00-000Z_${id}.jsonl`), `${header}\n`.padEnd(size, " "));
  }
  const zdotdir = join(home, "zsh");
  rmSync(zdotdir, { recursive: true, force: true });
  mkdirSync(zdotdir);
  const before = { SHELL: process.env.SHELL, ZDOTDIR: process.env.ZDOTDIR };
  Object.assign(process.env, { SHELL: "/bin/zsh", ZDOTDIR: zdotdir });
  return {
    zshrc: join(zdotdir, ".zshrc"),
    target: () => JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8")).targets.home,
    restore: () => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; },
  };
}

test("Pi sessions on a Git location: the page says how many, how large, where they go, that they can hold secrets, and what the shell gets; turned on, the shell's pi is set up; turned off, it goes", { skip: process.platform === "win32" || !existsSync("/bin/zsh") }, async () => {
  // The largest is not the first one read.
  const w = sessionsWorld([2048, 3 * 1024 * 1024], { at: 1 });
  try {
    writeFileSync(w.zshrc, "export KEPT=1\n");
    const view = await opened();
    await view.go(DOWN, ENTER);
    await until(() => row(view.shown(), "Pi sessions"), () => view.shown().join("\n"));
    assert.match(row(view.shown(), "Pi sessions"), /Pi sessions\s+off/);
    await view.go(DOWN);
    assert.ok(text(view.shown()).includes("Which Pi sessions sync with this location. pi -c on another computer then continues a project's latest session."), view.shown().join("\n"));
    await view.go(ENTER);
    await until(() => text(view.shown()).includes("Sync Pi's sessions with Home?"), () => view.shown().join("\n"));
    for (const said of [
      "This computer has 2 Pi sessions (3.0 MB in all).",
      "The largest is 3.0 MB, from /work/project.",
      "They are copied to Home, and from there to each computer that syncs sessions with Home.",
      "If you or a tool wrote a password, key or token in a session, anyone who can read Home can read it.",
      `These lines are added to ${w.zshrc} to do that:`,
      "# >>> pi-lot-pack sync >>>",
    ]) assert.ok(says(view.shown(), said), `${said}\n${view.shown().join("\n")}`);
    // The lines go on below, to their end line.
    await view.go("\x1b[6~");
    assert.ok(text(view.shown()).includes('command pi "$@" } # <<< pi-lot-pack sync <<<'), view.shown().join("\n"));
    assert.equal(w.target().sessions, undefined, "nothing saved before the answer");
    await view.go(TAB, ENTER);
    await until(() => view.terminal.saw("Pi's sessions now sync with Home. In a new terminal, pi -c and pi -r first fetch them from Home."), () => view.shown().join("\n"));
    assert.equal(w.target().sessions, true);
    assert.ok(readFileSync(w.zshrc, "utf8").startsWith("export KEPT=1\n\n# >>> pi-lot-pack sync >>>\n"));
    // Turned on, the list of sessions opens, with all of them chosen.
    await until(() => text(view.shown()).includes("Pi sessions with Home"), () => view.shown().join("\n"));
    assert.match(row(view.shown(), "All Pi sessions"), /All Pi sessions\s+on/);
    await view.go("b");
    await until(() => /Pi sessions\s+all/.test(row(view.shown(), "Pi sessions") ?? ""), () => view.shown().join("\n"));
    await view.go(ENTER);
    await until(() => row(view.shown(), "Stop syncing Pi sessions"), () => view.shown().join("\n"));
    await view.go(TAB, DOWN, ENTER);
    await until(() => view.terminal.saw(`Pi's sessions no longer sync with Home. The sessions already on Home stay there. The shell lines for Pi sessions were removed from ${w.zshrc}.`), () => view.shown().join("\n"));
    assert.equal(w.target().sessions, undefined);
    assert.equal(readFileSync(w.zshrc, "utf8"), "export KEPT=1\n");
    await view.close();
  } finally { w.restore(); }
});

test("Pi sessions where the shell has a pi of its own, or is not zsh or bash: they sync, and the lines are shown to add", { skip: process.platform === "win32" || !existsSync("/bin/zsh") }, async () => {
  const w = sessionsWorld([100]);
  try {
    writeFileSync(w.zshrc, 'pi() { command pi "$@"; }\n');
    const view = await opened();
    await view.go(DOWN, ENTER);
    await until(() => row(view.shown(), "Pi sessions"), () => view.shown().join("\n"));
    await view.go(DOWN, ENTER);
    await until(() => text(view.shown()).includes("This computer has 1 Pi session (1 KB)."), () => view.shown().join("\n"));
    assert.ok(!text(view.shown()).includes("The largest"), "not for one session");
    await view.go(TAB, ENTER);
    await until(() => text(view.shown()).includes("Lines for your shell settings"), () => view.shown().join("\n"));
    assert.ok(view.terminal.saw("Pi's sessions now sync with Home."), view.terminal.ui.notices.join("\n"));
    assert.ok(says(view.shown(), `Your shell already has a pi function or alias, so nothing was added to ${w.zshrc}. To fetch sessions before Pi starts, combine yours with these lines:`), view.shown().join("\n"));
    assert.ok(row(view.shown(), "Copy the lines"), view.shown().join("\n"));
    assert.equal(readFileSync(w.zshrc, "utf8"), 'pi() { command pi "$@"; }\n');
    assert.equal(w.target().sessions, true);
    await view.close();
    // Another shell: the page says so before.
    updateConfigSessions(undefined);
    process.env.SHELL = "/usr/local/bin/fish";
    const again = await opened();
    await again.go(DOWN, ENTER);
    await until(() => row(again.shown(), "Pi sessions"), () => again.shown().join("\n"));
    await again.go(DOWN, ENTER);
    await until(() => text(again.shown()).includes("Your shell is fish. The lines are added for zsh and bash only. To fetch sessions before Pi starts, add a function like this one to your shell settings:"), () => again.shown().join("\n"));
    await again.close();
  } finally { w.restore(); }
});

/** A session of Pi's in `cwd`, kept in Pi's sessions folder of `dir`: its name, if any, and the messages from the user. */
function writeSession(dir, cwd, n, { name, says = [] } = {}) {
  const id = `01a2c0de-0000-7000-8000-00000000010${n}`;
  const file = `2026-12-0${n}T00-00-00-000Z_${id}.jsonl`;
  const time = (second) => `2026-12-0${n}T00:00:0${second}.000Z`;
  const entries = [
    { type: "session", version: 3, id, timestamp: time(0), cwd },
    ...says.map((text, at) => ({ type: "message", id: `m${at}`, parentId: at ? `m${at - 1}` : null, timestamp: time(at + 1), message: { role: "user", content: [{ type: "text", text }] } })),
    ...(name ? [{ type: "session_info", id: "info", parentId: says.length ? `m${says.length - 1}` : null, timestamp: time(5), name }] : []),
  ];
  const folder = join(dir, "sessions", folderOf(cwd));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, file), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  return { path: `${folderOf(cwd)}/${file}`, file: join(folder, file) };
}

test("the list of Pi sessions: all of them first, then each project, this one marked; projects chosen together, and a project's sessions one by one", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  try {
    const mine = writeSession(agentDir, "/work/project", 1, { name: "fix the bug", says: ["first"] });
    const hello = writeSession(agentDir, "/work/project", 2, { says: ["hello  there"] });
    writeSession(agentDir, "/work/other", 3, { says: ["other work"] });
    // Another computer's session of a project this computer does not have, already on the location.
    const elsewhere = join(home, "elsewhere");
    rmSync(elsewhere, { recursive: true, force: true });
    writeSession(elsewhere, "/work/far", 4, { says: ["far away"] });
    await syncSessions({ choice: true, agentDir: elsewhere, targetId: "home", backend: gitDriver.create({ url: join(home, "remote.git"), branch: "main" }, { folder: join(elsewhere, "work") }), message: "sessions" });
    updateConfigSessions(true);

    const view = await opened(undefined, { cwd: "/work/project", sessionFile: mine.file });
    await view.go(DOWN, ENTER);
    await until(() => /Pi sessions\s+all/.test(row(view.shown(), "Pi sessions") ?? ""), () => view.shown().join("\n"));
    await view.go(DOWN, ENTER);
    await until(() => row(view.shown(), "/work/far"), () => view.shown().join("\n"));
    const list = view.shown();
    assert.match(row(list, "All Pi sessions"), /^\s*→?\s+All Pi sessions\s+on/, "a setting: no box");
    assert.match(row(list, "/work/project"), /\[ \] \/work\/project \(this project\)\s+all/);
    assert.match(row(list, "/work/other"), /\[ \] \/work\/other\s+all/);
    assert.match(row(list, "/work/far"), /\[ \] \/work\/far\s+all/);

    // /work/other chosen together with nothing else, and none of its sessions sync.
    await to(view, "/work/other");
    await view.go(" ", TAB, ENTER);
    await until(() => row(view.shown(), "Sync no sessions of 1 project"), () => view.shown().join("\n"));
    await to(view, "Sync no sessions of 1 project");
    await view.go(ENTER);
    await until(() => /\/work\/other\s+none/.test(row(view.shown(), "/work/other") ?? ""), () => view.shown().join("\n"));
    assert.deepEqual(w.target().sessions, { folders: ["--work-far--", "--work-project--"], files: [] });
    assert.match(row(view.shown(), "All Pi sessions"), /All Pi sessions\s+off/);
    await to(view, "/work/far");
    assert.ok(text(view.shown()).includes("1 session: 0 on this computer, 1 on Home."), view.shown().join("\n"));

    // This project's sessions: the latest first, by name or first message, this one marked.
    await to(view, "/work/project");
    await view.go(ENTER);
    await until(() => row(view.shown(), "All sessions of this project"), () => view.shown().join("\n"));
    const sessions = view.shown();
    assert.match(row(sessions, "All sessions of this project"), /All sessions of this project\s+on/);
    assert.match(row(sessions, "hello there"), /\[x\] \d{4}-\d\d-\d\d \d\d:\d\d  hello there$/);
    assert.match(row(sessions, "fix the bug"), /\[x\] .* fix the bug \(this session\)/);
    assert.ok(sessions.findIndex((line) => line.includes("hello there")) < sessions.findIndex((line) => line.includes("fix the bug")), "the latest first");
    await to(view, "hello there");
    assert.ok(text(view.shown()).includes("Only on this computer. When it is chosen, it is copied to Home."), view.shown().join("\n"));
    await view.go(ENTER);
    await until(() => /\[ \].*hello there/.test(row(view.shown(), "hello there") ?? ""), () => view.shown().join("\n"));
    assert.deepEqual(w.target().sessions, { folders: ["--work-far--"], files: [mine.path] });
    assert.match(row(view.shown(), "All sessions of this project"), /\s+off/);
    // Every session chosen again, one by one: two of two, not the whole project.
    await view.go(ENTER);
    await until(() => /\[x\].*hello there/.test(row(view.shown(), "hello there") ?? ""), () => view.shown().join("\n"));
    assert.deepEqual(w.target().sessions, { folders: ["--work-far--"], files: [mine.path, hello.path] });
    assert.match(row(view.shown(), "All sessions of this project"), /\s+off/);
    await view.go("b");
    await until(() => /\/work\/project.*\s+2 of 2/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
    // All of them again.
    await to(view, "All Pi sessions");
    await view.go(ENTER);
    await until(() => w.target().sessions === true, () => JSON.stringify(w.target().sessions));
    await view.close();
  } finally { w.restore(); }
});

test("the list of Pi sessions when the location cannot be read: this computer's are listed, and only all or none can be chosen", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  try {
    writeSession(agentDir, "/work/project", 1, { says: ["first"] });
    writeSession(agentDir, "/work/other", 2, { says: ["other"] });
    updateConfigSessions(true);
    // The repository is gone: the location cannot be read.
    rmSync(join(home, "remote.git"), { recursive: true, force: true });
    const view = await opened(undefined, { cwd: "/work/project" });
    await view.go(DOWN, ENTER);
    await until(() => /Pi sessions\s+all/.test(row(view.shown(), "Pi sessions") ?? ""), () => view.shown().join("\n"));
    await to(view, "Pi sessions");
    await view.go(ENTER);
    await until(() => row(view.shown(), "/work/other"), () => view.shown().join("\n"));
    const list = view.shown();
    assert.ok(says(list, "Only the sessions on this computer are listed, so you can choose all sessions or none. To choose some, open this list again when Home can be read."), list.join("\n"));
    assert.ok(!list.some((line) => line.includes("/work/") && (line.includes("[ ]") || line.includes("›"))), `no box and nothing to open:\n${list.join("\n")}`);
    assert.ok(says(list, "/work/project (this project): all") && says(list, "/work/other: all"), `how much of each syncs:\n${list.join("\n")}`);
    assert.equal(row(list, "With selected"), undefined);
    await to(view, "All Pi sessions");
    await view.go(ENTER);
    await until(() => JSON.stringify(w.target().sessions) === JSON.stringify({ folders: [], files: [] }), () => JSON.stringify(w.target().sessions));
    await view.close();
  } finally { w.restore(); }
});

test("the list of Pi sessions when the location cannot be read and this computer has none: does not claim the location is empty, and distinguishes stopped session sync from a removed location", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  try {
    updateConfigSessions(true);
    rmSync(join(home, "remote.git"), { recursive: true, force: true });
    const view = await opened(undefined, { cwd: "/work/project" });
    await view.go(DOWN, ENTER);
    await until(() => /Pi sessions\s+all/.test(row(view.shown(), "Pi sessions") ?? ""), () => view.shown().join("\n"));
    await to(view, "Pi sessions");
    await view.go(ENTER);
    await until(() => says(view.shown(), "Only the sessions on this computer are listed"), () => view.shown().join("\n"));
    const shown = text(view.shown());
    assert.ok(shown.includes("This computer has no Pi sessions yet."), view.shown().join("\n"));
    assert.ok(!shown.includes("There are no Pi sessions on this computer or on Home yet."), `must not claim unreadable location is empty:\n${view.shown().join("\n")}`);
    // Turn off Pi sessions in another window while the location itself stays: toggling refreshes the page.
    updateConfigSessions(undefined);
    await to(view, "All Pi sessions");
    await view.go(ENTER);
    await until(() => says(view.shown(), "Pi's sessions no longer sync with this location. Session sync was turned off in another Pi window."), () => view.shown().join("\n"));
    assert.ok(!text(view.shown()).includes("This location was removed in another Pi window."), view.shown().join("\n"));
    // Corrupt sync.json while a location page is open: reports unreadable settings, never "removed".
    writeFileSync(settingsPath(agentDir), "{broken");
    await view.go("b");
    await until(() => says(view.shown(), "cannot be read"), () => view.shown().join("\n"));
    assert.ok(!text(view.shown()).includes("This location was removed in another Pi window."), view.shown().join("\n"));
    await view.close();
    // Without a UI, /sync also reports unreadable settings instead of "no sync location".
    const notices = [];
    const { command } = loaded();
    await command.handler("", { hasUI: false, ui: { notify: (message, level) => notices.push([level, message]) } });
    assert.equal(notices.length, 1);
    assert.equal(notices[0][0], "warning");
    assert.match(notices[0][1], /cannot be read/);
  } finally { w.restore(); }
});

test("the list of Pi sessions in Pi's own dialogs: Select several offers the projects, not the setting All Pi sessions", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  try {
    writeSession(agentDir, "/work/project", 1, { says: ["first"] });
    writeSession(agentDir, "/work/other", 2, { says: ["other"] });
    updateConfigSessions(true);
    const asked = [];
    // Each answer is the first option that starts with it; then nothing, which goes back until /sync closes.
    const answers = ["Home", "Pi sessions", "Select several"];
    const ui = {
      notify: () => {},
      // As in Pi's modes without the terminal view: a custom view draws nothing.
      custom: async () => undefined,
      select: async (title, options) => {
        asked.push({ title, options });
        const wanted = answers.shift();
        return wanted === undefined ? undefined : options.find((option) => option.startsWith(wanted));
      },
    };
    const { command } = loaded();
    await command.handler("", { hasUI: true, cwd: "/work/project", ui });
    const several = asked.find((one) => one.options.some((option) => option.startsWith("[ ] /work/")));
    assert.ok(several, JSON.stringify(asked, null, 1));
    assert.deepEqual(several.options.filter((option) => option.startsWith("[")), ["[ ] /work/other", "[ ] /work/project (this project)"]);
    assert.equal(several.options.some((option) => option.includes("All Pi sessions")), false);
  } finally { w.restore(); }
});

/** Moves the cursor down to the row with `wanted`, in the list or in the actions below it. */
async function to(view, wanted) {
  for (let i = 0; i < 40; i++) {
    if (view.shown().some((line) => line.includes("→") && line.includes(wanted))) return;
    await view.go(i === 20 ? TAB : DOWN);
  }
  assert.fail(`no row with ${wanted}:\n${view.shown().join("\n")}`);
}

test("a folder location on this computer offers no Pi sessions", async () => {
  mkdirSync(target, { recursive: true });
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: [] } } }));
  const view = await opened();
  await view.go(DOWN, ENTER);
  const page = await until(() => row(view.shown(), "Remove this location") && view.shown(), () => view.shown().join("\n"));
  assert.equal(row(page, "Pi sessions"), undefined);
  await view.close();
});

/** Sets whether Home syncs sessions, as the settings file says. */
function updateConfigSessions(sessions) {
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  if (sessions) config.targets.home.sessions = true; else delete config.targets.home.sessions;
  writeFileSync(file, JSON.stringify(config));
}

test("Pi starting writes the script the shell's pi runs, for itself, where a location syncs sessions; not where none does", async () => {
  const pi = join(dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")))), "dist", "cli.js");
  const script = join(agentDir, "pi-lot-pack/sync/bin/pi-sessions");
  const started = process.argv[1];
  process.argv[1] = pi;
  try {
    mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
    // Another location that does not sync sessions: one that does is enough.
    writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "git", label: "Home", options: { url: join(home, "none.git"), branch: "main" }, joined: [] }, spare: { type: "git", label: "Spare", options: { url: join(home, "spare.git"), branch: "main" }, joined: [] } } }));
    const { start } = loaded();
    const ui = { notify() {}, setStatus() {} };
    start({ type: "session_start", reason: "startup" }, { hasUI: true, ui });
    await stays(() => !existsSync(script), "no script without sessions");
    updateConfigSessions(true);
    start({ type: "session_start", reason: "startup" }, { hasUI: true, ui });
    await until(() => existsSync(`${script}.mjs`) && existsSync(script), "the script");
    assert.ok(readFileSync(`${script}.mjs`, "utf8").includes(JSON.stringify(join(dirname(dirname(pi)), "dist", "config.js"))));
  } finally { process.argv[1] = started; }
});

test("the page on Pi sessions with none here, and with a largest one whose first line names no folder", { skip: process.platform === "win32" || !existsSync("/bin/zsh") }, async () => {
  const w = sessionsWorld([3 * 1024 * 1024, 100], { unreadable: 0 });
  try {
    const view = await opened();
    await view.go(DOWN, ENTER);
    await until(() => row(view.shown(), "Pi sessions"), () => view.shown().join("\n"));
    await view.go(DOWN, ENTER);
    await until(() => text(view.shown()).includes("This computer has 2 Pi sessions (3.0 MB in all). The largest is 3.0 MB. They are copied"), () => view.shown().join("\n"));
    await view.close();
    rmSync(join(agentDir, "sessions"), { recursive: true });
    const again = await opened();
    await again.go(DOWN, ENTER);
    await until(() => row(again.shown(), "Pi sessions"), () => again.shown().join("\n"));
    await again.go(DOWN, ENTER);
    await until(() => text(again.shown()).includes("This computer has no Pi sessions yet. They are copied"), () => again.shown().join("\n"));
    await again.close();
  } finally { w.restore(); }
});

// What a sync changed here, on Pi's event bus: an extension that reads its file again says so, and needs no /reload.
const footerItem = { id: "footer", path: "pi-lot-pack/super-footer.json", kind: "file" };
const footer = (events) => {
  const handles = () => events.emit("sync:handles", { v: 1, source: "super-footer", paths: ["pi-lot-pack/super-footer.json"] });
  events.on("sync:hello", handles);
  handles();
};

/** A location `home` with Pi's settings and the footer's settings on it, joined here; neither file is here yet. */
async function bothThere({ atStart = false, only = ["pi-settings", "footer"] } = {}) {
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: only } } }));
  const driver = fsDriver.create({ folder: target }, { folder: home });
  assert.equal(await addToList(driver, settings), "done");
  assert.equal(await addToList(driver, footerItem), "done");
  writeFileSync(join(target, "settings.json"), JSON.stringify({ theme: "light" }, null, 2));
  mkdirSync(join(target, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(target, "pi-lot-pack/super-footer.json"), "{}");
}

const sorted = (sent) => sent.map((message) => ({ ...message, paths: [...message.paths].sort() }));

test("the sync at Pi's start says on the bus which files it changed here; /reload is asked only for those no extension reads again", async () => {
  await bothThere({ atStart: true });
  const events = bus();
  // Loaded before sync: it hears sync's hello.
  footer(events);
  const { start } = loaded(events);
  const statuses = [];
  start({ type: "session_start", reason: "startup" }, { hasUI: true, ui: { notify() {}, setStatus: (key, value) => statuses.push([key, value]) } });
  await until(() => statuses.some(([key]) => key === "sync"), "the status after the sync");
  assert.deepEqual(sorted(events.sent), [{ v: 1, paths: ["pi-lot-pack/super-footer.json", "settings.json"] }]);
  assert.deepEqual(statuses.filter(([key]) => key === "sync"), [["sync", "sync: files changed (/reload)"]]);
});

test("the sync at Pi's start that changed only a file an extension reads again leaves no status; one that changed nothing sends nothing", async () => {
  await bothThere({ atStart: true, only: ["footer"] });
  const events = bus();
  const { start } = loaded(events);
  // Loaded after sync: it says so at its own load.
  footer(events);
  const statuses = [];
  const ui = { notify() {}, setStatus: (key, value) => statuses.push([key, value]) };
  start({ type: "session_start", reason: "startup" }, { hasUI: true, ui });
  await until(() => statuses.some(([key]) => key === "sync"), "the status after the sync");
  assert.deepEqual(events.sent, [{ v: 1, paths: ["pi-lot-pack/super-footer.json"] }]);
  assert.deepEqual(statuses.filter(([key]) => key === "sync"), [["sync", undefined]]);
  const again = bus();
  footer(again);
  const second = loaded(again);
  statuses.length = 0;
  second.start({ type: "session_start", reason: "startup" }, { hasUI: true, ui });
  await until(() => statuses.some(([key]) => key === "sync"), "the status after the second sync");
  assert.deepEqual(again.sent, [], "nothing changed: nothing sent");
});

test("/sync now says on the bus which files it changed here, and asks /reload only for the others", async () => {
  await bothThere();
  const events = bus();
  footer(events);
  const { command } = loaded(events);
  const notices = [];
  const statuses = [];
  const ui = { notify: (message) => notices.push(message), setStatus: (key, value) => statuses.push([key, value]) };
  await command.handler("now", { hasUI: false, ui });
  assert.deepEqual(sorted(events.sent), [{ v: 1, paths: ["pi-lot-pack/super-footer.json", "settings.json"] }]);
  assert.equal(notices.at(-1), "Synced. 2 files changed on this computer. Run /reload to use 1 of them.");
  assert.deepEqual(statuses.filter(([key]) => key === "sync").at(-1), ["sync", "sync: files changed (/reload)"]);
  // Only the footer's file: said, and no /reload.
  writeFileSync(join(target, "pi-lot-pack/super-footer.json"), "{ \"glyphs\": \"unicode\" }");
  await command.handler("now", { hasUI: false, ui });
  assert.deepEqual(events.sent.at(-1), { v: 1, paths: ["pi-lot-pack/super-footer.json"] });
  assert.equal(notices.at(-1), "Synced. 1 file changed on this computer.");
  assert.deepEqual(statuses.filter(([key]) => key === "sync").at(-1), ["sync", undefined]);
  // Nothing changed: nothing sent.
  await command.handler("now", { hasUI: false, ui });
  assert.equal(events.sent.length, 2);
  assert.equal(notices.at(-1), "Synced. Nothing changed on this computer.");
});

test("/sync says on the bus what each of its syncs changed here, the round before a question too; a preview sends nothing", async () => {
  await bothThere();
  // The settings changed differently here and there since the last sync: the first round writes the footer's file
  // and asks about the setting; the round after the answer writes the setting.
  assert.ok(Array.isArray(await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "test" })));
  writeFileSync(join(target, "settings.json"), JSON.stringify({ theme: "dark" }, null, 2));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "solarized" }, null, 2));
  writeFileSync(join(target, "pi-lot-pack/super-footer.json"), "{ \"glyphs\": \"unicode\" }");
  const events = bus();
  footer(events);
  const view = await opened(events);
  // The preview first: it writes nothing and sends nothing.
  await view.go(TAB, DOWN, ENTER);
  await until(() => text(view.shown()).includes("What a sync changes"), "the preview");
  assert.deepEqual(events.sent, []);
  await view.go("b");
  await until(() => row(view.shown(), "Sync now"), "back on the location's page");
  await view.go(UP, ENTER);
  await until(() => text(view.shown()).includes("settings.json: theme changed differently on this computer and on Home."), () => view.shown().join("\n"));
  assert.deepEqual(events.sent, [{ v: 1, paths: ["pi-lot-pack/super-footer.json"] }], "the first round's change, before the question");
  await view.go(DOWN, ENTER);
  await until(() => view.terminal.saw("Synced. 2 files changed on this computer. Run /reload to use 1 of them."), () => view.shown().join("\n"));
  assert.deepEqual(events.sent, [{ v: 1, paths: ["pi-lot-pack/super-footer.json"] }, { v: 1, paths: ["settings.json"] }]);
  await view.close();
});

test("/sync whose round after a question finds another sync running keeps what the round before it left: its question still waits", async () => {
  await bothThere();
  assert.ok(Array.isArray(await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "test" })));
  writeFileSync(join(target, "settings.json"), JSON.stringify({ theme: "dark" }, null, 2));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "solarized" }, null, 2));
  writeFileSync(join(target, "pi-lot-pack/super-footer.json"), "{ \"glyphs\": \"unicode\" }");
  try { initTheme(); } catch { /* already */ }
  const { command } = loaded();
  const terminal = piScreen({ rows: 40, width: 110 });
  const statuses = [];
  let closed = false;
  const page = command.handler("", { mode: "tui", hasUI: true, cwd: "/work/project", ui: { ...terminal.ui, setStatus: (key, value) => statuses.push([key, value]) } }).finally(() => { closed = true; });
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } };
  await go(TAB, ENTER);
  await until(() => text(shown()).includes("settings.json: theme changed differently on this computer and on Home."), () => shown().join("\n"));
  assert.equal(readFileSync(join(agentDir, "pi-lot-pack/super-footer.json"), "utf8"), "{ \"glyphs\": \"unicode\" }", "the first round wrote it");
  const release = await holdRunLock(agentDir);
  try {
    await go(DOWN, ENTER);
    await until(() => terminal.saw("Another Pi window is syncing now."), () => shown().join("\n"));
  } finally { await release(); }
  for (let i = 0; i < 6 && !closed; i++) await go(ESC);
  await ends(page, "the page");
  // The answer was not used: the question waits, which the status line says before the file that changed.
  assert.deepEqual(statuses.filter(([key]) => key === "sync").at(-1), ["sync", "sync: 1 question (/sync)"]);
});

test("/sync whose round after a question fails at the location still says what the round before it changed and left", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  await bothThere();
  assert.ok(Array.isArray(await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "test" })));
  writeFileSync(join(target, "settings.json"), JSON.stringify({ theme: "dark" }, null, 2));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ theme: "solarized" }, null, 2));
  writeFileSync(join(target, "pi-lot-pack/super-footer.json"), "{ \"glyphs\": \"unicode\" }");
  const view = await opened();
  await view.go(TAB, ENTER);
  await until(() => text(view.shown()).includes("settings.json: theme changed differently on this computer and on Home."), () => view.shown().join("\n"));
  // The location cannot be read for the round after the answer.
  chmodSync(target, 0o000);
  try {
    await view.go(DOWN, ENTER);
    await until(() => view.terminal.saw("1 question waits."), () => view.shown().join("\n"));
    assert.ok(view.terminal.saw("1 file changed on this computer. Run /reload to use it."), view.shown().join("\n"));
  } finally { chmodSync(target, 0o755); }
  await view.close();
});
