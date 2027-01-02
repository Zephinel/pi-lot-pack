// /sync in the real list view and the one view, on a modelled Pi screen: what the user does from a computer with no
// sync yet to files on a location, the question a sync asks, and the sync when Pi starts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
const { sessionsOfProject, syncAll } = await import("../service.ts");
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
const LEFT = "\x1b[D";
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
  const page = command.handler("", { mode: "tui", hasUI: true, cwd, sessionManager: { getSessionFile: () => sessionFile }, ui: terminal.ui });
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  const close = () => terminal.close(page);
  return { go, shown, close, terminal };
}

test("/sync offers now, session and continue, with what each does, and nothing once one is typed in full", () => {
  const complete = loaded().command.getArgumentCompletions;
  assert.deepEqual(complete("").map((item) => item.value), ["now", "session", "continue"]);
  for (const typed of ["n", "no"]) assert.deepEqual(complete(typed).map((item) => item.value), ["now"], typed);
  for (const typed of ["s", "sess"]) assert.deepEqual(complete(typed).map((item) => item.value), ["session"], typed);
  assert.match(complete("")[0].description, /every location now/);
  assert.match(complete("")[1].description, /this Pi session now/);
  for (const typed of ["now", "session", "continue", "x", "now "]) assert.equal(complete(typed), null, typed);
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
  // With no item the keys are on the first action, adding; a sync and a preview are below it, as on every location.
  const empty = view.shown();
  assert.ok(empty.findIndex((line) => line.includes("Add a file or folder")) < empty.findIndex((line) => line.includes("Sync now")), empty.join("\n"));
  assert.ok(row(empty, "→") && row(empty, "→").includes("Add from a template"), empty.join("\n"));
  // A folder on this computer holds no Pi sessions: one tab, and no tab bar.
  assert.ok(!text(empty).includes("Configurations") && !text(empty).includes("Sessions"), empty.join("\n"));
  assert.ok(text(empty).includes("Sets of items for Pi"), empty.join("\n"));
  const templates = await view.go(ENTER);
  assert.ok(row(templates, "Agents and extensions"), templates.join("\n"));
  const pi = await view.go(ENTER);
  assert.match(row(pi, "settings.json"), /\[x\] settings\.json/);
  assert.match(row(pi, "keybindings.json"), /\[ \] keybindings\.json\s+not on this computer/);
  // ← goes back to the templates, one step; nothing was added, so the list is not read again.
  const readsBefore = reads(view);
  const back = await view.go(LEFT);
  assert.ok(row(back, "Agents and extensions"), back.join("\n"));
  assert.equal(reads(view), readsBefore, "no new reading of the list");
  await view.go(ENTER, TAB, ENTER);
  // Added: back on the templates, to add from another, with the paths said.
  await until(() => row(view.shown(), "Agents and extensions") && view.terminal.saw("Added settings.json. The next sync puts it on this location."), () => view.shown().join("\n"));
  // Kept on this computer only: nothing was written to the location.
  assert.equal(existsSync(join(target, "_sync/items.json")), false);
  await view.go(LEFT);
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
  await view.go(LEFT);
  await until(() => row(view.shown(), "Sync now (adds 1 item)") && !busy(view), "back on the location's page");
  await view.go(UP, ENTER);
  await until(() => view.terminal.saw("Added 1 item to target.") && view.terminal.saw("Synced. Nothing changed on this computer."), "the sync's result");
  assert.deepEqual(JSON.parse(readFileSync(join(target, "settings.json"), "utf8")), { theme: "dark" });
  assert.ok(existsSync(join(target, "_sync/items.json")));
  await until(() => /settings\.json\s+on/.test(row(view.shown(), "settings.json") ?? "") && row(view.shown(), "Sync now") && !row(view.shown(), "Sync now (adds"), "the item on, and Sync now back at the top");
  // The sync waited on the location's page, under its title; the preview, which opens a page, on a waiting page of its own.
  assert.ok(!view.terminal.saw(/^(?!.*target .*\/).*Syncing…/), "the sync: no waiting page");
  assert.ok(!view.terminal.saw(/target .*\/.*Reading both sides…/), "the preview: not on the location's page");
  // Removed from the location's list with d: gone from the page after one wait, which also reads the list again.
  await to(view, "settings.json");
  await view.go("d");
  await until(() => says(view.shown(), "Remove settings.json?"), () => view.shown().join("\n"));
  const from = view.terminal.frames.length;
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("This location has no items yet.") && !busy(view), () => view.shown().join("\n"));
  assert.ok(view.terminal.frames.slice(from).some((frame) => row(frame.lines.map(strip), "Removing the item from the list…")), "the wait");
  assert.ok(!view.terminal.frames.slice(from).some((frame) => row(frame.lines.map(strip), "Reading the location…")), "no second wait");
  assert.deepEqual(JSON.parse(readFileSync(join(target, "_sync/items.json"), "utf8")).items, []);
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
  await view.go(LEFT);
  await until(() => row(view.shown(), "review"), "the item on the location's page");
  // The cursor is back on Add a file or folder…: Esc in a folder inside the first goes to the first page at once,
  // here the location's page.
  await view.go(ENTER, "/", "prompts", ENTER);
  await until(() => row(view.shown(), "review.md"), "a folder inside the first");
  await view.go(ESC);
  await until(() => row(view.shown(), "Remove this location") && /review\.md\s+to add/.test(row(view.shown(), "review") ?? ""), () => view.shown().join("\n"));
  // Not on the location yet: removed with d at once, on this computer only, and the page is empty again. Shift+Tab goes
  // from the adding back to the list, past the block of a sync.
  await view.go("\x1b[Z", "d");
  await until(() => view.terminal.saw("Removed prompts/review.md from the items to add.") && text(view.shown()).includes("This location has no items yet."), () => view.shown().join("\n"));
  assert.ok(Object.values(JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8")).targets).every((one) => one.pending === undefined));
  assert.equal(existsSync(join(target, "_sync/items.json")), false);
  await view.close();
});

test("Add a file or folder… with the rules of Permissions: added, and the notice says what they do on the other computers", async () => {
  mkdirSync(join(agentDir, "pi-lot-pack/permissions/state"), { recursive: true });
  const view = await opened();
  await addFolder(view, target);
  await until(() => text(view.shown()).includes("This location has no items yet."), "the location's page");
  await view.go(DOWN, ENTER);
  await view.go(TAB, ENTER, join(agentDir, "pi-lot-pack/permissions"), ENTER);
  await until(() => view.terminal.saw("Added pi-lot-pack/permissions. The next sync puts it on this location. It holds the rules and settings of Permissions: on each computer where it is on, they decide what Pi can do."), () => view.shown().join("\n"));
  const { targets } = JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8"));
  assert.deepEqual(Object.values(targets).flatMap((one) => one.pending ?? []).map((item) => item.path), ["pi-lot-pack/permissions"]);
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
  await view.go(LEFT);
  await until(() => row(view.shown(), "~/notes/todo.md"), "the item on the location's page");
  // Only it: none of the paths before it was added.
  assert.deepEqual(view.shown().filter((line) => /~\/\S+\s+to add/.test(line)).map((line) => line.match(/~\/\S+/)[0]), ["~/notes/todo.md"]);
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

test("← on a question of a sync goes back to the list: what was answered before it is done, the rest is asked again", async () => {
  const items = ["a", "b", "c"].map((name) => ({ id: name, path: `${name}.md`, kind: "file" }));
  const here = (name) => join(agentDir, `${name}.md`);
  const there = (name) => join(target, `${name}.md`);
  for (const { id } of items) writeFileSync(here(id), "first");
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: items.map((item) => item.id) } } }));
  for (const item of items) assert.equal(await addToList(fsDriver.create({ folder: target }, { folder: home }), item), "done");
  assert.ok(Array.isArray(await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "test" })));
  for (const { id } of items) { writeFileSync(here(id), "here"); writeFileSync(there(id), "there"); }
  const view = await opened();
  const asks = (name) => until(() => text(view.shown()).includes(`${name}.md changed`), () => view.shown().join("\n"));
  await view.go(TAB, ENTER);
  await asks("a");
  assert.ok(row(view.shown(), "←/escape/ctrl+c back"), view.shown().join("\n"));
  // The first is answered; ← on the second does not ask the third.
  await view.go(DOWN, ENTER);
  await asks("b");
  await view.go(LEFT);
  // The answers given are done by a round that waits on the page.
  await until(() => row(view.shown(), "Sync now") && !busy(view), () => view.shown().join("\n"));
  assert.ok(!view.terminal.saw("c.md changed"), "the third was not asked");
  assert.deepEqual(items.map(({ id }) => readFileSync(here(id), "utf8")), ["there", "here", "here"]);
  assert.deepEqual(items.map(({ id }) => readFileSync(there(id), "utf8")), ["there", "there", "there"]);
  // Asked again at the next sync; "Decide later" goes to the next one.
  await view.go(ENTER);
  await asks("b");
  await view.go(DOWN, DOWN, ENTER);
  await asks("c");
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
  // Its page names the repository, and starts on its items, the tab where a new location has its work.
  assert.ok(text(view.shown()).includes(`Home repo ${remote}`), view.shown().join("\n"));
  assert.match(row(view.shown(), "Configurations"), /Branch\s+\[ Configurations \]\s+Sessions/);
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
    await view.go(LEFT);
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

for (const locked of [false, true]) test(`Sign in again with a name of the SSH config: ${locked ? "when the new address cannot be saved, the location keeps its address and its sign-in" : "the location gets the new address, keeps the rest, and what it signed in with before goes"}`, { skip: process.platform === "win32" }, () => withSshNames(["right-key"], "right-key", async (remote) => {
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const token = join(agentDir, "pi-lot-pack/sync/targets/by-name/secrets/token");
  const was = { type: "git", label: "by-name", options: { url: `nas-test:${remote}`, branch: "dev" }, joined: ["pi-settings"] };
  mkdirSync(join(token, ".."), { recursive: true });
  writeFileSync(token, "old");
  writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { "by-name": was } }));
  const view = await opened();
  await view.go(DOWN, ENTER);
  await until(() => row(view.shown(), "Sign in again") && !busy(view), () => view.shown().join("\n"));
  await to(view, "Sign in again");
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("How should this computer sign in to by-name?"), () => view.shown().join("\n"));
  await view.go(TAB, DOWN, ENTER);
  await until(() => row(view.shown(), "right-key"), () => view.shown().join("\n"));
  const release = locked ? await holdRunLock(agentDir) : undefined;
  await view.go(ENTER);
  await until(() => row(view.shown(), "Sign in again") && !busy(view), () => view.shown().join("\n"));
  const now = JSON.parse(readFileSync(file, "utf8")).targets["by-name"];
  if (locked) {
    assert.deepEqual(now, was);
    assert.equal(readFileSync(token, "utf8"), "old");
    await ends(release(), "the other sync");
  } else {
    assert.deepEqual(now, { ...was, options: { url: `right-key:${remote}`, branch: "dev" } });
    assert.equal(existsSync(token), false, "the sign-in before goes");
    assert.ok(!row(view.shown(), "The branches could not be read."), view.shown().join("\n"));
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

test("the rules of Permissions on a location: not turned on for a second computer, the row says what they do, and the user can turn them on", async () => {
  mkdirSync(target, { recursive: true });
  const backend = fsDriver.create({ folder: target }, { folder: home });
  assert.equal(await addToList(backend, [settings, { id: "rules", path: "pi-lot-pack/permissions/state/user.json", kind: "file" }]), "done");
  const view = await opened();
  await addFolder(view, target);
  await until(() => view.terminal.saw("Added target. Turned on 1 item already on target. 1 item on target can change what Pi is allowed to do and stays off. Turn it on only if you trust every computer that syncs target."), () => view.shown().join("\n"));
  await until(() => row(view.shown(), "pi-lot-pack/permissions"), "the location's page");
  assert.match(row(view.shown(), "pi-lot-pack/permissions"), /\s+off/);
  await to(view, "pi-lot-pack/permissions");
  assert.ok(says(view.shown(), "the rules from your other computers also decide what Pi can do here"), view.shown().join("\n"));
  await view.go(" ");
  await until(() => /\s+on\s*$/.test(row(view.shown(), "pi-lot-pack/permissions") ?? ""), () => view.shown().join("\n"));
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

/** A Git location, Home; Pi's sessions here: `sizes` in bytes, the first from `cwd`. */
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
  return {
    remote,
    target: () => JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8")).targets.home,
  };
}

/** Branches in the bare repository `remote`, each a commit after the one before, empty. */
function branchesIn(remote, names) {
  const tree = execFileSync("git", ["--git-dir", remote, "mktree"], { input: "" }).toString().trim();
  let parent;
  for (const name of names) {
    const commit = execFileSync("git", ["--git-dir", remote, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", name]).toString().trim();
    execFileSync("git", ["--git-dir", remote, "update-ref", `refs/heads/${name}`, commit]);
    parent = commit;
  }
}
const branchesOf = (remote) => execFileSync("git", ["--git-dir", remote, "for-each-ref", "--format=%(refname:short)", "refs/heads"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
const commitOf = (remote, name) => execFileSync("git", ["--git-dir", remote, "rev-parse", `refs/heads/${name}`], { encoding: "utf8" }).trim();

/** A Git location `home` on main, whose repository has `names`, and this computer remembers a file of it. */
function gitWorld(names = ["main", "dev"]) {
  const remote = join(home, "remote.git");
  rmSync(remote, { recursive: true, force: true });
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  branchesIn(remote, names);
  mkdirSync(join(agentDir, "pi-lot-pack/sync"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "git", label: "Home", options: { url: remote, branch: "main" }, joined: ["pi-settings"] } } }));
  writeFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), JSON.stringify({ v: 1, targets: { home: { "settings.json": { hash: "h", rev: "r", item: "pi-settings" } } } }));
  const target = () => JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync.json"), "utf8")).targets.home;
  const remembered = () => JSON.parse(readFileSync(join(agentDir, "pi-lot-pack/sync/state.json"), "utf8")).targets.home;
  return { remote, target, remembered };
}

/** The location's page, open on its Branch tab once the branches are read. */
async function branchPage() {
  const view = await opened();
  await view.go(DOWN, ENTER);
  await until(() => row(view.shown(), "Each branch has its own"), () => view.shown().join("\n"));
  return view;
}

test("a Git location's page starts on its branches: this computer's and the default are marked; another, selected, takes this computer to it, and what this computer remembered goes", async () => {
  const w = gitWorld(["main", "dev", "laptop"]);
  const view = await branchPage();
  const page = view.shown();
  assert.match(row(page, "[ Branch ]"), /\[ Branch \]\s+Configurations\s+Sessions/);
  assert.match(row(page, " main "), /main\s+this computer, default, selected/);
  assert.ok(row(page, "New branch from main") && !row(page, "Sync with main") && !row(page, "Delete main"), page.join("\n"));
  assert.ok(text(page).includes("This computer syncs with this branch. The actions below are for this branch."), page.join("\n"));
  await to(view, " dev");
  await view.go(ENTER);
  await until(() => /dev\s+selected/.test(row(view.shown(), " dev") ?? ""), () => view.shown().join("\n"));
  assert.ok(row(view.shown(), "Sync with dev") && row(view.shown(), "Delete dev"), view.shown().join("\n"));
  // Tab goes to the first action for the branch selected, and the keys say so.
  assert.ok(text(view.shown()).includes("tab go to Sync with dev"), view.shown().join("\n"));
  // The location was read before its page opened, on a waiting page of its own, not on the page it was opened from.
  assert.ok(!view.terminal.saw(/Sync locations.*Reading the location…|Reading the location….*Sync locations/), "not on the first page");
  await view.go(TAB, ENTER);
  await until(() => view.terminal.saw("This computer now syncs with the branch dev. The first sync with it compares both sides again."), () => view.shown().join("\n"));
  assert.ok(view.terminal.saw(/\[ Branch \].* [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Reading the branch… /), "said on the page while it goes");
  assert.ok(!view.terminal.saw(/^(?!.*\[ Branch \]).*Reading the branch…/), "no waiting page");
  assert.deepEqual(w.target().options.branch, "dev");
  assert.deepEqual(w.target().joined, ["pi-settings"]);
  assert.equal(w.remembered(), undefined);
  await until(() => /dev\s+this computer, selected/.test(row(view.shown(), " dev") ?? ""), () => view.shown().join("\n"));
  await view.close();
});

test("a new branch from the one this computer syncs with: made at its commit in the repository, this computer goes to it and keeps what it remembered; a name taken, or one Git cannot have beside another, is said", async () => {
  const w = gitWorld(["main", "dev"]);
  const view = await branchPage();
  await to(view, "New branch from main");
  // Typed in its own row, on the page: the example in it, the tabs and the other actions in place.
  const box = await view.go(ENTER);
  assert.ok(/→ laptop/.test(text(box)) && text(box).includes("[ Branch ]") && row(box, "Sync now") && text(box).includes("enter submit") && /escape\S* cancel/.test(text(box)), box.join("\n"));
  assert.ok(!text(box).includes("Name of the new branch"), "no text box of its own");
  // Esc puts the row back, and nothing is made.
  const back = await view.go("x", ESC);
  assert.ok(row(back, "New branch from main") && text(back).includes("[ Branch ]"), back.join("\n"));
  await view.go(ENTER, "dev", ENTER);
  await until(() => view.terminal.saw("Home has a branch named dev, or a branch whose name Git cannot have beside it. Type another name."), () => view.shown().join("\n"));
  await to(view, "New branch from main");
  await view.go(ENTER, "dev/x", ENTER);
  await until(() => view.terminal.saw("Home has a branch named dev/x, or a branch whose name Git cannot have beside it."), () => view.shown().join("\n"));
  await to(view, "New branch from main");
  await view.go(ENTER, "bad..name", ENTER);
  await until(() => view.terminal.saw("This is not a branch name that Git accepts."), () => view.shown().join("\n"));
  assert.deepEqual(branchesOf(w.remote), ["dev", "main"]);
  await to(view, "New branch from main");
  await view.go(ENTER, "laptop", ENTER);
  await until(() => view.terminal.saw("Created the branch laptop from main. This computer now syncs with it."), () => view.shown().join("\n"));
  assert.ok(view.terminal.saw(/\[ Branch \].* [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Creating the branch… /), "said on the page while it is made");
  assert.ok(!view.terminal.saw(/^(?!.*\[ Branch \]).*Creating the branch/), "no waiting page");
  assert.equal(commitOf(w.remote, "laptop"), commitOf(w.remote, "main"));
  assert.equal(w.target().options.branch, "laptop");
  assert.deepEqual(w.remembered(), { "settings.json": { hash: "h", rev: "r", item: "pi-settings" } }, "the same files: nothing to compare again");
  await until(() => /laptop\s+this computer, selected/.test(row(view.shown(), "laptop") ?? ""), () => view.shown().join("\n"));
  await view.close();
});

test("a repository with no branch to copy: New branch… makes another name this computer's branch, which the next sync makes; one on the repository is taken", async () => {
  const w = gitWorld([]);
  const view = await branchPage();
  assert.match(row(view.shown(), " main ") ?? "", /main\s+this computer, made at the next sync/);
  assert.ok(!row(view.shown(), "New branch from"), view.shown().join("\n"));
  await to(view, "New branch");
  await view.go(ENTER, "laptop", ENTER);
  await until(() => view.terminal.saw("This computer now syncs with the new branch laptop. The next sync makes it."), () => view.shown().join("\n"));
  assert.equal(w.target().options.branch, "laptop");
  assert.deepEqual(branchesOf(w.remote), [], "nothing is made before the sync");
  assert.equal(w.remembered(), undefined, "another branch: the first sync compares both sides");
  await until(() => /laptop\s+this computer, made at the next sync/.test(row(view.shown(), "laptop") ?? ""), () => view.shown().join("\n"));
  await view.close();
  // Another computer made a branch meanwhile: a name it has is taken, and this computer stays on its own.
  branchesIn(w.remote, ["dev", "feat/x+y"]);
  const again = await branchPage();
  await until(() => row(again.shown(), " dev"), () => again.shown().join("\n"));
  await to(again, "New branch");
  await again.go(ENTER, "dev", ENTER);
  await until(() => again.terminal.saw("Home has a branch named dev, or a branch whose name Git cannot have beside it. Type another name."), () => again.shown().join("\n"));
  await to(again, "New branch");
  await again.go(ENTER, "dev/x", ENTER);
  await until(() => again.terminal.saw("Home has a branch named dev/x, or a branch whose name Git cannot have beside it."), () => again.shown().join("\n"));
  // Also beside a branch whose name the sync does not list.
  await to(again, "New branch");
  await again.go(ENTER, "feat", ENTER);
  await until(() => again.terminal.saw("Home has a branch named feat, or a branch whose name Git cannot have beside it."), () => again.shown().join("\n"));
  assert.equal(w.target().options.branch, "laptop");
  await again.close();
});

test("this computer's branch deleted on another computer, in a repository left with no branch: New branch… with its name again syncs with it, not refused as deleted; also when the setting could not be saved, as it was asked for anew", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const w = gitWorld(["main"]);
  const first = await branchPage();
  await first.close();
  execFileSync("git", ["--git-dir", w.remote, "update-ref", "-d", "refs/heads/main"]);
  const mainRow = (view) => view.shown().find((line) => /→? ?main {2}/.test(line.trim())) ?? "";
  const failing = await branchPage();
  await until(() => /main\s+this computer, not in the repository/.test(mainRow(failing)), () => failing.shown().join("\n"));
  chmodSync(join(agentDir, "pi-lot-pack"), 0o500);
  try {
    await to(failing, "New branch");
    await failing.go(ENTER, "main", ENTER);
    await until(() => failing.terminal.saw("That setting was not saved.") && !busy(failing), () => failing.shown().join("\n"));
  } finally { chmodSync(join(agentDir, "pi-lot-pack"), 0o755); }
  await failing.close();
  const view = await branchPage();
  await until(() => /main\s+this computer, made at the next sync/.test(mainRow(view)), () => view.shown().join("\n"));
  await to(view, "New branch");
  await view.go(ENTER, "main", ENTER);
  await until(() => view.terminal.saw("This computer now syncs with the new branch main. The next sync makes it."), () => view.shown().join("\n"));
  await until(() => /main\s+this computer, made at the next sync/.test(mainRow(view)), () => view.shown().join("\n"));
  await to(view, "Sync now");
  await view.go(ENTER);
  // Not refused as the branch deleted on another computer: this computer asked for it anew.
  await until(() => view.terminal.saw("Synced.") && !busy(view), () => view.shown().join("\n"));
  assert.ok(!view.terminal.saw("is no longer on Home, so nothing synced"), view.shown().join("\n"));
  await view.close();
});

test("a branch is deleted from the repository after one yes; not while another computer wrote to it since the list was read; never this computer's or the default", async () => {
  const w = gitWorld(["main", "dev", "old"]);
  const view = await branchPage();
  await to(view, " dev");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Delete dev"), () => view.shown().join("\n"));
  // Another computer writes to dev after the list was read: a commit of its own, whatever the second.
  const tree = execFileSync("git", ["--git-dir", w.remote, "mktree"], { input: "" }).toString().trim();
  const written = execFileSync("git", ["--git-dir", w.remote, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit-tree", tree, "-p", commitOf(w.remote, "dev"), "-m", "written elsewhere"]).toString().trim();
  execFileSync("git", ["--git-dir", w.remote, "update-ref", "refs/heads/dev", written]);
  await to(view, "Delete dev");
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("Delete the branch dev from Home?"), () => view.shown().join("\n"));
  assert.ok(says(view.shown(), "Its configurations and Pi sessions are deleted from Home for every computer."), view.shown().join("\n"));
  await view.go(ENTER);
  await until(() => view.terminal.saw("The branch dev was not deleted because another computer wrote to it just now."), () => view.shown().join("\n"));
  assert.ok(branchesOf(w.remote).includes("dev"));
  // Read again, as it is now: deleted.
  await to(view, "Delete dev");
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("Delete the branch dev from Home?"), () => view.shown().join("\n"));
  await view.go(ENTER);
  await until(() => view.terminal.saw("Deleted the branch dev from Home."), () => view.shown().join("\n"));
  assert.ok(view.terminal.saw(/\[ Branch \].* [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Deleting the branch… /), "said on the page while it goes");
  assert.ok(!view.terminal.saw(/^(?!.*\[ Branch \]).*Deleting the branch…/), "no waiting page");
  assert.deepEqual(branchesOf(w.remote), ["main", "old"]);
  await until(() => !view.shown().some((line) => /^\s*(→\s+)?dev\b/.test(line)), () => view.shown().join("\n"));
  // No would mean nothing changes.
  await to(view, " old");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Delete old"), () => view.shown().join("\n"));
  await to(view, "Delete old");
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("Delete the branch old from Home?"), () => view.shown().join("\n"));
  await view.go(DOWN, ENTER);
  await until(() => row(view.shown(), "Delete old"), () => view.shown().join("\n"));
  assert.deepEqual(branchesOf(w.remote), ["main", "old"]);
  // Another Pi window takes this computer to the branch while the question is open: it is not deleted.
  await to(view, "Delete old");
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("Delete the branch old from Home?"), () => view.shown().join("\n"));
  const file = join(agentDir, "pi-lot-pack/sync.json");
  writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { home: { ...w.target(), options: { url: w.remote, branch: "old" } } } }));
  await view.go(ENTER);
  await until(() => view.terminal.saw("The branch old was not deleted because this computer now syncs with it."), () => view.shown().join("\n"));
  assert.deepEqual(branchesOf(w.remote), ["main", "old"]);
  await view.close();
});

test("the branch this computer syncs with, deleted on another computer: the page says so and selects the default; a sync says so, and makes nothing again", async () => {
  const w = gitWorld(["main", "laptop"]);
  const file = join(agentDir, "pi-lot-pack/sync.json");
  writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { home: { ...w.target(), options: { url: w.remote, branch: "laptop" } } } }));
  // Read once, so known; then deleted elsewhere.
  assert.ok(Array.isArray(await syncAll(agentDir, { now: new Date(Date.UTC(2026, 0, 1)), message: "test" })));
  execFileSync("git", ["--git-dir", w.remote, "update-ref", "-d", "refs/heads/laptop"]);
  const view = await branchPage();
  const page = view.shown();
  assert.ok(says(page, "The branch laptop is no longer on Home, so nothing syncs. Choose another branch or make a new one."), page.join("\n"));
  assert.ok(page.some((line) => /laptop\s+this computer, not in the repository/.test(line)), page.join("\n"));
  assert.match(row(page, " main "), /main\s+default, selected/);
  assert.ok(row(page, "Sync with main"), page.join("\n"));
  await to(view, "Sync now");
  await view.go(ENTER);
  await until(() => view.terminal.saw("The branch that this computer syncs with is no longer on Home, so nothing synced with it."), () => view.shown().join("\n"));
  assert.deepEqual(branchesOf(w.remote), ["main"]);
  await view.close();
});

test("the Sessions tab after this computer goes to another branch lists that branch's sessions", { skip: process.platform === "win32" }, async () => {
  const w = gitWorld(["main", "dev"]);
  const elsewhere = join(home, "elsewhere-dev");
  rmSync(elsewhere, { recursive: true, force: true });
  writeSession(elsewhere, "/work/dev-only", 2, { says: ["on dev"] });
  await syncSessions({ choice: true, agentDir: elsewhere, targetId: "home", backend: gitDriver.create({ url: w.remote, branch: "dev" }, { folder: join(elsewhere, "work") }), message: "sessions" });
  const view = await branchPage();
  await view.go("`", "`");
  await until(() => row(view.shown(), "Sync all Pi sessions") && !row(view.shown(), "Reading the Pi sessions"), () => view.shown().join("\n"));
  assert.ok(!row(view.shown(), "/work/dev-only"), "main has none");
  await view.go("`");
  await until(() => row(view.shown(), "Each branch has its own"), () => view.shown().join("\n"));
  await to(view, " dev");
  await view.go(ENTER);
  await to(view, "Sync with dev");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Each branch has its own") && says(view.shown(), "This computer now syncs with the branch dev."), () => view.shown().join("\n"));
  await view.go("`", "`");
  await until(() => row(view.shown(), "/work/dev-only"), () => view.shown().join("\n"));
  await view.close();
});

test("the branches read again and stopped with Esc: the page still says what was read before, not that nothing was read", { skip: process.platform === "win32" }, async () => {
  const w = gitWorld(["main", "dev"]);
  // SSH that cannot sign in while `fail` is there, and that waits until Git is stopped while `hang` is.
  const bin = join(home, "ssh-bin");
  mkdirSync(bin, { recursive: true });
  const ssh = join(bin, "ssh");
  writeFileSync(ssh, `#!/bin/sh
if [ "$1" = -G ]; then echo 'hostname proxy.test'; exit; fi
for last; do :; done
if [ -e ${bin}/fail ]; then echo 'Permission denied (publickey).' >&2; exit 255; fi
if [ -e ${bin}/hang ]; then cat > /dev/null; exit 255; fi
exec sh -c "$last"
`, { mode: 0o755 });
  writeFileSync(join(bin, "fail"), "");
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const settingsNow = JSON.parse(readFileSync(file, "utf8"));
  settingsNow.targets.home.options.url = `git@hang-test:${w.remote}`;
  writeFileSync(file, JSON.stringify(settingsNow));
  const before = process.env.GIT_SSH_COMMAND;
  process.env.GIT_SSH_COMMAND = ssh;
  try {
    const view = await branchPage();
    await until(() => row(view.shown(), "The branches could not be read."), () => view.shown().join("\n"));
    const unread = row(view.shown(), "The branches could not be read.");
    rmSync(join(bin, "fail"));
    writeFileSync(join(bin, "hang"), "");
    await to(view, "Try again");
    await view.go(ENTER);
    await until(() => busy(view), () => view.shown().join("\n"));
    await view.go(ESC);
    await until(() => !busy(view), () => view.shown().join("\n"));
    assert.equal(row(view.shown(), "The branches could not be read."), unread, view.shown().join("\n"));
    assert.ok(!row(view.shown(), "The branches were not read."), view.shown().join("\n"));
    await view.close();
  } finally {
    if (before === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = before;
  }
});

test("stopping a location reread with Esc also cancels its local known-branch check", { skip: process.platform === "win32" }, async () => {
  gitWorld(["main", "dev"]);
  const view = await branchPage();
  await until(() => row(view.shown(), " dev") && !busy(view), () => view.shown().join("\n"));
  await to(view, "Preview changes");
  await view.go(ENTER);
  await until(() => text(view.shown()).includes("What a sync changes"), () => view.shown().join("\n"));
  // Replace git on PATH so only rev-parse (including knownBranch) hangs while ls-remote and fetch succeed.
  const bin = join(home, "hang-rev-parse-bin");
  const pidFile = join(home, "rev-parse.pid");
  rmSync(bin, { recursive: true, force: true });
  rmSync(pidFile, { force: true });
  mkdirSync(bin, { recursive: true });
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh
case " $* " in *" rev-parse "*) echo $$ >> "${pidFile}"; exec tail -f /dev/null;; esac
exec "${realGit}" "$@"
`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  const pids = () => (existsSync(pidFile) ? readFileSync(pidFile, "utf8").trim().split(/\s+/).map(Number).filter((id) => id > 0) : []);
  const alive = (id) => { try { process.kill(id, 0); return true; } catch { return false; } };
  try {
    await view.go(LEFT);
    await until(() => busy(view) && pids().length >= 2, () => view.shown().join("\n"));
    await view.go(ESC);
    await until(() => !busy(view), () => view.shown().join("\n"));
    await until(() => pids().every((id) => !alive(id)), "rev-parse exited on Esc");
    await view.close();
  } finally {
    process.env.PATH = before;
    for (const id of pids()) if (alive(id)) process.kill(id, "SIGKILL");
  }
});

test("a Git location whose address in the settings Git would read as an option: its branches are not read, and the tab says so", async () => {
  const w = gitWorld(["main"]);
  const marker = join(home, "ran");
  rmSync(marker, { force: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { ...w.target(), options: { url: `--upload-pack=touch ${marker}`, branch: "main" } } } }));
  const view = await opened();
  await view.go(DOWN, ENTER);
  await until(() => says(view.shown(), "The branches could not be read."), () => view.shown().join("\n"));
  assert.equal(existsSync(marker), false);
  await view.close();
});

/** The location's page, on its Sessions tab once the sessions are read. */
async function sessionsTab(options) {
  const view = await opened(undefined, options);
  await view.go(DOWN);
  await openLocation(view);
  return view;
}

/** From the first page, with the cursor on the location. */
async function openLocation(view) {
  await view.go(ENTER);
  await until(() => row(view.shown(), "Each branch has its own"), () => view.shown().join("\n"));
  await view.go("`", "`");
  await until(() => row(view.shown(), "Sync all Pi sessions") && !row(view.shown(), "Reading the Pi sessions"), () => view.shown().join("\n"));
}

test("the Sessions tab: the line about passwords, this project first, nothing chosen at first; Sync all chooses every project, and a project taken off turns it off and leaves the others", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  writeSession(agentDir, "/work/other", 3, { says: ["other work"] });
  const mine = writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const view = await sessionsTab({ cwd: "/work/project", sessionFile: mine.file });
  // Read on the page itself, the tabs and the actions in place: no page of its own to wait on.
  assert.ok(view.terminal.saw(/\[ Sessions \].* [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Reading the Pi sessions… .*Sync all Pi sessions.*Remove this location/), "the tab while it reads, with the turning mark");
  assert.ok(!view.terminal.saw(/^(?!.*\[ Sessions \]).*Reading the Pi sessions/), "no waiting page");
  const list = view.shown();
  assert.ok(says(list, "Anyone who can read Home can read these sessions, including any passwords in them."), list.join("\n"));
  assert.match(row(list, "/work/project"), /\[ \] \/work\/project \(this project\)\s+none/);
  assert.match(row(list, "/work/other"), /\[ \] \/work\/other\s+none/);
  assert.ok(list.findIndex((line) => line.includes("/work/project")) < list.findIndex((line) => line.includes("/work/other")), "this project first, though the other is later");
  assert.match(row(list, "Sync all Pi sessions"), /\[ \] Sync all Pi sessions/);
  assert.ok(!row(list, "With selected") && !row(list, "Stop syncing"), list.join("\n"));
  await to(view, "Sync all Pi sessions");
  await view.go(" ");
  await until(() => /\[x\] \/work\/other\s+all/.test(row(view.shown(), "/work/other") ?? ""), () => view.shown().join("\n"));
  assert.equal(w.target().sessions, true);
  assert.match(row(view.shown(), "/work/project"), /\[x\] .*\s+all/);
  await view.go("\x1b[Z", " ");
  await until(() => /\[ \] \/work\/project.*\s+none/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
  assert.deepEqual(w.target().sessions, { folders: [folderOf("/work/other")], files: [] });
  assert.match(row(view.shown(), "Sync all Pi sessions"), /\[ \] Sync all Pi sessions/);
  assert.match(row(view.shown(), "/work/other"), /\[x\] \/work\/other\s+all/);
  await view.close();
});

test("one session ticked in a project shows [-] on the list at once; Space then takes the whole project, and again none, which is no choice at all", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  const mine = writeSession(agentDir, "/work/project", 1, { name: "fix the bug", says: ["first"] });
  writeSession(agentDir, "/work/project", 2, { says: ["hello  there"] });
  const view = await sessionsTab({ cwd: "/work/project", sessionFile: mine.file });
  await to(view, "/work/project");
  assert.ok(text(view.shown()).includes("2 sessions: 2 on this computer, 0 on Home."), view.shown().join("\n"));
  await view.go(ENTER);
  await until(() => row(view.shown(), "All sessions of this project"), () => view.shown().join("\n"));
  assert.match(row(view.shown(), "fix the bug"), /\[ \] .* fix the bug \(this session\)/);
  // The whole project is ticked as its sessions are, and ticks them.
  assert.match(row(view.shown(), "All sessions of this project"), /\[ \] All sessions of this project\s*$/);
  await to(view, "All sessions of this project");
  await view.go(" ");
  await until(() => /\[x\] All sessions/.test(row(view.shown(), "All sessions of this project") ?? "") && /\[x\].*fix the bug/.test(row(view.shown(), "fix the bug") ?? ""), () => view.shown().join("\n"));
  await view.go(" ");
  await until(() => /\[ \] All sessions/.test(row(view.shown(), "All sessions of this project") ?? ""), () => view.shown().join("\n"));
  await to(view, "fix the bug");
  await view.go(" ");
  await until(() => /\[x\].*fix the bug/.test(row(view.shown(), "fix the bug") ?? ""), () => view.shown().join("\n"));
  await view.go(LEFT);
  await until(() => /\[-\] \/work\/project.*\s+1 of 2/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
  assert.deepEqual(w.target().sessions, { folders: [], files: [mine.path] });
  await view.go(" ");
  await until(() => /\[x\] \/work\/project.*\s+all/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
  assert.deepEqual(w.target().sessions, { folders: [folderOf("/work/project")], files: [] });
  await view.go(" ");
  await until(() => /\[ \] \/work\/project.*\s+none/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
  assert.equal("sessions" in w.target(), false);
  // Every session ticked one by one: [x], and its help says that new ones do not sync.
  await view.go(ENTER);
  await until(() => row(view.shown(), "All sessions of this project"), () => view.shown().join("\n"));
  await to(view, "hello there");
  await view.go(" ");
  await to(view, "fix the bug");
  await view.go(" ");
  await until(() => /\[x\].*fix the bug/.test(row(view.shown(), "fix the bug") ?? ""), () => view.shown().join("\n"));
  await view.go(LEFT);
  await until(() => /\[x\] \/work\/project.*\s+2 of 2/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
  assert.ok(text(view.shown()).includes("New sessions of this project do not sync."), view.shown().join("\n"));
  await view.close();
});

test("Sync now on the Sessions tab: Syncing… takes the place of its row until all of the page is read again; the list never leaves, what another computer added is on it, and the result stays until a key", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const view = await sessionsTab({ cwd: "/work/project" });
  await to(view, "/work/project");
  await view.go(" ");
  await until(() => /\[x\] \/work\/project/.test(row(view.shown(), "/work/project") ?? ""), () => view.shown().join("\n"));
  const elsewhere = join(home, "elsewhere-now");
  rmSync(elsewhere, { recursive: true, force: true });
  writeSession(elsewhere, "/work/far", 2, { says: ["far"] });
  await syncSessions({ choice: true, agentDir: elsewhere, targetId: "home", backend: gitDriver.create({ url: w.remote, branch: "main" }, { folder: join(elsewhere, "work") }), message: "sessions" });
  assert.ok(!row(view.shown(), "/work/far"));
  await to(view, "Sync now");
  const from = view.terminal.frames.length;
  await view.go(ENTER);
  await until(() => row(view.shown(), "Synced. Nothing changed on this computer."), () => view.shown().join("\n"));
  const frames = view.terminal.frames.slice(from).map((frame) => frame.lines.map(strip));
  assert.ok(frames.some((lines) => /^ → [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Syncing…\s*$/.test(row(lines, "Syncing…") ?? "") && !row(lines, "Sync now")), "said in place of the row");
  for (const lines of frames) assert.ok(row(lines, "/work/project") && !row(lines, "Reading the"), lines.join("\n"));
  assert.ok(row(view.shown(), "/work/far"), "read again");
  assert.match(row(view.shown(), "→"), /→ Sync now\s*$/);
  await settled();
  assert.ok(row(view.shown(), "Synced."), "the result stays");
  await view.go(UP);
  assert.ok(!row(view.shown(), "Synced."), "until a key");
  await view.close();
});

test("what is selected is counted under the list; its page lists it, and only Save writes: Cancel, ← and Esc leave it as it was", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  const bug = writeSession(agentDir, "/work/project", 1, { name: "fix the bug", says: ["first"] });
  const hello = writeSession(agentDir, "/work/project", 2, { says: ["hello there"] });
  const third = writeSession(agentDir, "/work/project", 3, { says: ["not this one"] });
  for (const n of [4, 5]) writeSession(agentDir, "/work/whole", n, { says: ["whole"] });
  const choose = (sessions) => writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { ...w.target(), sessions } } }));
  const both = { folders: [folderOf("/work/whole")], files: [bug.path, hello.path] };
  choose(both);
  const view = await sessionsTab({ cwd: "/work/project" });
  assert.match(row(view.shown(), "Selected:"), /Selected: 4 sessions in 2 projects +›/);
  const openPage = async () => { await to(view, "Selected:"); await view.go(ENTER); await until(() => row(view.shown(), "Selected sessions"), () => view.shown().join("\n")); };
  await openPage();
  const list = view.shown();
  assert.ok(row(list, "/work/project (this project)") && !row(list, "not this one"), list.join("\n"));
  assert.match(row(list, "fix the bug"), /\[x\]/);
  assert.match(row(list, "All sessions of this project"), /\[x\] All sessions of this project +2/);
  // Taken off and left without Save: nothing is written, and it is said, except after Cancel.
  for (const [leave, said] of [[async () => view.go(LEFT), true], [async () => { await view.go(ESC); await openLocation(view); }, false], [async () => { await to(view, "Cancel"); await view.go(ENTER); }, false]]) {
    await to(view, "fix the bug");
    await view.go(" ");
    assert.match(row(view.shown(), "fix the bug"), /\[ \]/);
    assert.deepEqual(w.target().sessions, both, "not written yet");
    await leave();
    await until(() => row(view.shown(), "Selected: 4 sessions in 2 projects"), () => view.shown().join("\n"));
    assert.equal(row(view.shown(), "The changes to the selection were not saved.") !== undefined, said);
    assert.deepEqual(w.target().sessions, both);
    await openPage();
    assert.match(row(view.shown(), "fix the bug"), /\[x\]/, "as it is saved");
  }
  // Turned off and on again is no change; the whole project and one session go, and what another window added stays and
  // is counted.
  await to(view, "hello there");
  await view.go(" ", " ");
  await to(view, "fix the bug");
  await view.go(" ");
  await to(view, "All sessions of this project");
  await view.go(" ");
  choose({ ...both, files: [...both.files, third.path] });
  await to(view, "Save");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Saved.") && row(view.shown(), "Selected: 2 sessions in 1 project"), () => view.shown().join("\n"));
  assert.deepEqual(w.target().sessions, { folders: [], files: [hello.path, third.path] });
  // A project chosen whole that has no sessions now still syncs those that come: it is not said that none sync.
  choose({ folders: [folderOf("/work/empty")], files: [hello.path] });
  await openPage();
  await view.go(" ");
  await to(view, "Save");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Saved."), () => view.shown().join("\n"));
  assert.ok(!says(view.shown(), "no longer sync"), view.shown().join("\n"));
  assert.deepEqual(w.target().sessions, { folders: [folderOf("/work/empty")], files: [] });
  // The last one taken off: nothing is selected, so there is no row to open.
  choose({ folders: [], files: [hello.path] });
  await view.go(ESC);
  await openLocation(view);
  await openPage();
  await view.go(" ");
  await to(view, "Save");
  await view.go(ENTER);
  await until(() => says(view.shown(), "Saved. Pi sessions no longer sync with Home."), () => view.shown().join("\n"));
  assert.equal("sessions" in w.target(), false);
  assert.ok(!row(view.shown(), "Selected:"));
  await to(view, "Sync all Pi sessions");
  await view.go(" ");
  await until(() => w.target().sessions === true, "all");
  assert.ok(!row(view.shown(), "Selected:"), "all is said by its own row");
  await view.close();
});

test("the selection that could not be saved is said and stays on its page, to save again", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const w = sessionsWorld([]);
  const one = writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const two = writeSession(agentDir, "/work/project", 2, { says: ["second"] });
  const chosen = { folders: [], files: [one.path, two.path] };
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { ...w.target(), sessions: chosen } } }));
  const view = await sessionsTab({ cwd: "/work/project" });
  await to(view, "Selected:");
  await view.go(ENTER);
  await until(() => row(view.shown(), "Selected sessions"), () => view.shown().join("\n"));
  await to(view, "first");
  await view.go(" ");
  await to(view, "Save");
  chmodSync(join(agentDir, "pi-lot-pack"), 0o500);
  try {
    await view.go(ENTER);
    await until(() => says(view.shown(), "That setting was not saved."), () => view.shown().join("\n"));
  } finally { chmodSync(join(agentDir, "pi-lot-pack"), 0o755); }
  assert.ok(row(view.shown(), "Selected sessions"), view.shown().join("\n"));
  assert.match(row(view.shown(), "first"), /\[ \]/, "still taken off");
  assert.deepEqual(w.target().sessions, chosen);
  await view.go(ENTER);
  await until(() => row(view.shown(), "Saved.") && row(view.shown(), "→ Selected: 1 session in 1 project"), () => view.shown().join("\n"));
  assert.deepEqual(w.target().sessions, { folders: [], files: [two.path] });
  await view.close();
});

test("another window changes which sessions sync while the selection is open: its own are kept and counted; where Save would write what the page did not show, nothing is written, and it is said", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  const one = writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const two = writeSession(agentDir, "/work/project", 2, { says: ["second"] });
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const write = (target) => writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { home: target } }));
  const both = { folders: [], files: [one.path, two.path] };
  const start = w.target();
  let made = 2;
  for (const [change, kept] of [
    // A session started and chosen there since the list was read.
    [(more) => ({ ...start, sessions: { folders: [], files: [...both.files, more.path] } }), (more) => ({ folders: [], files: [two.path, more.path] })],
    // The whole project, or all sessions, chosen there: without one of them, it would not be what that window chose.
    [() => ({ ...start, sessions: { folders: [folderOf("/work/project")], files: [] } })],
    [() => ({ ...start, sessions: true })],
    // Another place under the same name.
    [() => ({ ...start, options: { ...start.options, branch: "other" }, sessions: both })],
  ]) {
    write({ ...start, sessions: both });
    const view = await sessionsTab({ cwd: "/work/project" });
    await to(view, "Selected:");
    await view.go(ENTER);
    await until(() => row(view.shown(), "Selected sessions"), () => view.shown().join("\n"));
    await to(view, "first");
    await view.go(" ");
    const more = writeSession(agentDir, "/work/project", ++made, { says: [`later ${made}`] });
    const there = change(more);
    write(there);
    const saved = statSync(file).ino;
    await to(view, "Save");
    const from = view.terminal.frames.length;
    await view.go(ENTER);
    if (kept) {
      await until(() => row(view.shown(), "Saved.") && row(view.shown(), "Selected: 2 sessions in 1 project"), () => view.shown().join("\n"));
      assert.deepEqual(w.target().sessions, kept(more));
      // Its next one is counted too when it comes with a change made here.
      const last = writeSession(agentDir, "/work/other", ++made, { says: ["elsewhere"] });
      write({ ...start, sessions: { folders: [], files: [...kept(more).files, last.path] } });
      await to(view, "/work/project");
      await view.go(" ");
      await until(() => /Selected: \d+ sessions in 2 projects/.test(row(view.shown(), "Selected:") ?? ""), () => view.shown().join("\n"));
      assert.deepEqual(w.target().sessions, { folders: [folderOf("/work/project")], files: [last.path] });
      assert.ok(!view.terminal.frames.slice(from).some((frame) => row(frame.lines.map(strip), "Reading the")), "read behind the list, which stays");
    } else {
      await until(() => says(view.shown(), "Your choice was not applied.") && row(view.shown(), "Sync all Pi sessions") && !busy(view), () => view.shown().join("\n"));
      assert.ok(!says(view.shown(), "Saved."), view.shown().join("\n"));
      assert.deepEqual(w.target(), there);
      assert.equal(statSync(file).ino, saved, "the file is not written");
    }
    await view.close();
  }
});

test("a project taken off whole in the selection, while another window takes single sessions of it instead: those stay, nothing is written, and it is said; taken off there too, it is no change", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  const one = writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  writeSession(agentDir, "/work/project", 2, { says: ["second"] });
  const kept = writeSession(agentDir, "/work/other", 3, { says: ["other"] });
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const start = w.target();
  const write = (sessions) => writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { home: { ...start, sessions } } }));
  for (const [there, said] of [[{ folders: [], files: [one.path, "--work-project--/new.jsonl", kept.path] }, "Your choice was not applied."], [{ folders: [], files: [kept.path] }, "Saved."]]) {
    write({ folders: [folderOf("/work/project")], files: [kept.path] });
    const view = await sessionsTab({ cwd: "/work/project" });
    await to(view, "Selected:");
    await view.go(ENTER);
    await until(() => row(view.shown(), "Selected sessions"), () => view.shown().join("\n"));
    await to(view, "All sessions of this project");
    await view.go(" ");
    write(there);
    await to(view, "Save");
    await view.go(ENTER);
    await until(() => says(view.shown(), said) && row(view.shown(), "Sync all Pi sessions"), () => view.shown().join("\n"));
    assert.deepEqual(w.target().sessions, there);
    await view.close();
  }
});

test("Sync now while another window syncs, with a session that window chose not yet read: it is said, and the session is read all the same", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  const one = writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const start = w.target();
  const write = (files) => writeFileSync(file, JSON.stringify({ v: 1, atStart: false, targets: { home: { ...start, sessions: { folders: [], files } } } }));
  write([one.path]);
  const view = await sessionsTab({ cwd: "/work/project" });
  await to(view, "Sync now");
  const more = writeSession(agentDir, "/work/far", 2, { says: ["far"] });
  write([one.path, more.path]);
  const release = await holdRunLock(agentDir);
  try {
    await view.go(ENTER);
    await until(() => says(view.shown(), "Another Pi window is syncing now."), () => view.shown().join("\n"));
    await until(() => row(view.shown(), "/work/far") && row(view.shown(), "Selected: 2 sessions in 2 projects"), () => view.shown().join("\n"));
  } finally { await release(); }
  await view.close();
});

test("a sync that is done, stopped while the page is read again: it says how it went, and the sessions are read again, not left as before the sync", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const view = await sessionsTab({ cwd: "/work/project" });
  await to(view, "/work/project");
  await view.go(" ");
  const elsewhere = join(home, "elsewhere-stopped");
  rmSync(elsewhere, { recursive: true, force: true });
  writeSession(elsewhere, "/work/far", 2, { says: ["far"] });
  await syncSessions({ choice: true, agentDir: elsewhere, targetId: "home", backend: gitDriver.create({ url: w.remote, branch: "main" }, { folder: join(elsewhere, "work") }), message: "sessions" });
  // Git that waits until it is stopped when it is asked for the branches, which only the page asks for, after the sync.
  const bin = join(home, "git-bin");
  mkdirSync(bin, { recursive: true });
  const before = process.env.PATH;
  const git = execFileSync("sh", ["-c", "command -v git"]).toString().trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh
if [ "$1" = ls-remote ]; then : > ${bin}/waits; exec tail -f /dev/null; fi
exec ${git} "$@"
`, { mode: 0o755 });
  rmSync(join(bin, "waits"), { force: true });
  process.env.PATH = `${bin}:${before}`;
  try {
    await to(view, "Sync now");
    await view.go(ENTER);
    await until(() => existsSync(join(bin, "waits")), () => view.shown().join("\n"));
    assert.ok(busy(view) && !row(view.shown(), "/work/far"), view.shown().join("\n"));
    await view.go(ESC);
    await until(() => row(view.shown(), "Synced."), () => view.shown().join("\n"));
    await until(() => row(view.shown(), "/work/far"), () => view.shown().join("\n"));
  } finally { process.env.PATH = before; }
  await view.close();
});

/** /sync continue as Pi runs it in `cwd`; `pi`: what differs from an idle Pi whose session is not kept. */
function continued({ cwd = "/work/project", file, idle = true, hasUI = true } = {}) {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows: 40, width: 110 });
  const switched = [];
  const ran = loaded().command.handler("continue", {
    mode: "tui", hasUI, cwd, ui: terminal.ui, isIdle: () => idle, sessionManager: { getSessionFile: () => file },
    switchSession: async (path) => { switched.push(path); return { cancelled: false }; },
  });
  return { terminal, switched, ran, shown: () => terminal.shown().map(strip), go: async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } } };
}

test("/sync continue where the location cannot be reached says why, offers to try again, and opens a session that is here", async () => {
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  const url = join(home, "continue.git");
  rmSync(url, { recursive: true, force: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "git", label: "Home", options: { url, branch: "main" }, joined: [], sessions: true } } }));
  writeSession(agentDir, "/work/project", 1, { says: ["fix the footer"] });
  writeSession(agentDir, "/work/project", 2, { says: ["later one"] });
  writeSession(agentDir, "/work/other", 3, { says: ["another project"] });
  const view = continued();
  await until(() => text(view.shown()).includes("Continue a session"), () => view.shown().join("\n"));
  const all = text(view.shown());
  assert.ok(all.includes("This list is possibly missing new messages. Home did not sync") || /This list is possibly missing new messages\. .*Home/.test(all), all);
  assert.ok(all.indexOf("later one") < all.indexOf("fix the footer"), "the latest first");
  assert.ok(!all.includes("another project") && !all.includes("(new messages)"), all);
  // Reachable again: the line goes, and so does the offer.
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
  assert.ok(row(view.shown(), "Try again"), all);
  await view.go(TAB, ENTER);
  await until(() => row(view.shown(), "later one") && !row(view.shown(), "Try again") && !busy(view), () => view.shown().join("\n"));
  await view.go(ENTER);
  await ends(view.ran, "the command");
  assert.equal(view.switched.length, 1);
  assert.match(view.switched[0], /--work-project--\/2026-12-02T/);
  // Left with Esc: nothing is opened.
  const left = continued();
  await until(() => row(left.shown(), "later one"), () => left.shown().join("\n"));
  await left.go(ESC);
  await ends(left.ran, "the command");
  assert.deepEqual(left.switched, []);
  const none = continued({ cwd: "/work/new" });
  await until(() => text(none.shown()).includes("This project has no Pi sessions yet."), () => none.shown().join("\n"));
  await none.go(ESC);
  await ends(none.ran, "the command");
});

test("/sync continue says which session could not come here, and why", async () => {
  sessionsWorld([]);
  updateConfigSessions(true);
  const { file } = writeSession(agentDir, "/work/project", 1, { says: ["fix the footer"] });
  writeFileSync(file, readFileSync(file, "utf8").trimEnd());
  const view = continued();
  await until(() => text(view.shown()).includes("Continue a session"), () => view.shown().join("\n"));
  assert.ok(says(view.shown(), "on this computer was not synced because its last line is not complete."), view.shown().join("\n"));
  assert.ok(row(view.shown(), "Try again"));
  await view.go(ESC);
  await ends(view.ran, "the command");
});

test("/sync continue says why it opens no list: no screen, Pi at work, a session kept elsewhere, no location that can hold sessions", async () => {
  const says = async (pi) => { const view = continued(pi); await ends(view.ran, "the command"); assert.deepEqual([view.terminal.opened, view.switched], [0, []]); return view.terminal.ui.notices; };
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: [] } } }));
  assert.deepEqual(await says(), ["No sync location can hold Pi sessions. Add a Git repository or a network folder in /sync."]);
  sessionsWorld([]);
  assert.deepEqual(await says({ hasUI: false }), ["/sync continue needs the terminal view. This session cannot show it."]);
  assert.deepEqual(await says({ idle: false }), ["Pi is still working. Run /sync continue when it is done."]);
  assert.deepEqual(await says({ file: "/elsewhere/x.jsonl" }), ["Pi saves this project's sessions outside its sessions folder, so they do not sync."]);
  // A network folder that is not connected now can still hold sessions: the list opens and says that it is not connected.
  const share = join(home, "not-connected");
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { nas: { type: "fs", label: "NAS", options: { folder: join(share, "pi"), mount: share, share: true }, joined: [], sessions: true } } }));
  writeSession(agentDir, "/work/project", 1, { says: ["here only"] });
  const view = continued();
  await until(() => row(view.shown(), "here only"), () => view.shown().join("\n"));
  assert.ok(says(view.shown(), "NAS is not connected, so this list is possibly missing new messages."), view.shown().join("\n"));
  await view.go(ESC);
  await ends(view.ran, "the command");
});

test("/sync continue lists this project's sessions on a location that this computer does not sync them with; the one chosen syncs from then on, comes here and opens", async () => {
  const w = sessionsWorld([]);
  writeSession(agentDir, "/work/project", 1, { says: ["here only"] });
  const elsewhere = join(home, "elsewhere");
  rmSync(elsewhere, { recursive: true, force: true });
  const far = writeSession(elsewhere, "/work/project", 2, { says: ["from the laptop"] });
  writeSession(elsewhere, "/work/other", 3, { says: ["another project"] });
  await syncSessions({ choice: true, agentDir: elsewhere, targetId: "home", backend: gitDriver.create({ url: join(home, "remote.git"), branch: "main" }, { folder: join(elsewhere, "work") }), message: "sessions" });
  const view = continued();
  await until(() => row(view.shown(), "from the laptop"), () => view.shown().join("\n"));
  const all = text(view.shown());
  assert.ok(all.indexOf("from the laptop") < all.indexOf("here only") && !all.includes("another project"), all);
  assert.ok(all.includes("On a location that this computer does not sync it with. Gets it, syncs it from now on, and opens it here."), all);
  await view.go(ENTER);
  await ends(view.ran, "the command");
  assert.deepEqual(w.target().sessions, { folders: [], files: [far.path] });
  assert.ok(existsSync(join(agentDir, "sessions", ...far.path.split("/"))));
  assert.equal(view.switched.length, 1);
  assert.match(view.switched[0], /2026-12-02T/);
});

test("/sync continue: a session chosen from a location that cannot be read when it is fetched is not chosen, and its row stays to try again", async () => {
  const w = sessionsWorld([]);
  writeSession(agentDir, "/work/project", 1, { says: ["here only"] });
  const elsewhere = join(home, "elsewhere");
  rmSync(elsewhere, { recursive: true, force: true });
  writeSession(elsewhere, "/work/project", 2, { says: ["from the laptop"] });
  const remote = join(home, "remote.git");
  await syncSessions({ choice: true, agentDir: elsewhere, targetId: "home", backend: gitDriver.create({ url: remote, branch: "main" }, { folder: join(elsewhere, "work") }), message: "sessions" });
  const view = continued();
  await until(() => row(view.shown(), "from the laptop"), () => view.shown().join("\n"));
  // The location goes away after the list was read.
  renameSync(remote, `${remote}.away`);
  await view.go(ENTER);
  await until(() => view.terminal.saw("This session could not be copied to this computer, so it was not opened. The list says why."), () => view.shown().join("\n"));
  assert.ok(row(view.shown(), "from the laptop"), view.shown().join("\n"));
  assert.equal("sessions" in w.target(), false, "the choice made for it went back");
  // Back again: chosen, fetched and opened.
  renameSync(`${remote}.away`, remote);
  await to(view, "from the laptop");
  await view.go(ENTER);
  await ends(view.ran, "the command");
  assert.equal(view.switched.length, 1);
  assert.equal(w.target().sessions.files.length, 1);
});

test("/sync continue does not list a session deleted here, also from a location listed before the one whose pass finds that it was deleted", async () => {
  const first = join(home, "first.git"), second = join(home, "second.git");
  for (const url of [first, second]) { rmSync(url, { recursive: true, force: true }); execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]); }
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  // The first location in the settings does not sync sessions with this computer; the second syncs them all.
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: {
    first: { type: "git", label: "First", options: { url: first, branch: "main" }, joined: [] },
    second: { type: "git", label: "Second", options: { url: second, branch: "main" }, joined: [], sessions: true },
  } }));
  const mine = writeSession(agentDir, "/work/project", 1, { says: ["deleted later"] });
  const elsewhere = join(home, "elsewhere-first");
  rmSync(elsewhere, { recursive: true, force: true });
  writeSession(elsewhere, "/work/project", 1, { says: ["deleted later"] });
  await syncSessions({ choice: true, agentDir: elsewhere, targetId: "first", backend: gitDriver.create({ url: first, branch: "main" }, { folder: join(elsewhere, "work") }), message: "sessions" });
  const here = (path) => existsSync(join(agentDir, "sessions", ...path.split("/")));
  const options = { message: "test" };
  const before = await sessionsOfProject(agentDir, folderOf("/work/project"), options, here);
  assert.deepEqual(before.unchosen, [], "here: it opens as it is, not from First");
  rmSync(mine.file);
  const after = await sessionsOfProject(agentDir, folderOf("/work/project"), options, here);
  assert.deepEqual(after.unchosen, [], "deleted here: not offered from First");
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

test("the Sessions tab when the location cannot be read: this computer's projects as text, all or none, and Try again", { skip: process.platform === "win32" }, async () => {
  const w = sessionsWorld([]);
  writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  writeSession(agentDir, "/work/other", 2, { says: ["other"] });
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const some = (choice) => { const config = JSON.parse(readFileSync(file, "utf8")); config.targets.home.sessions = choice; writeFileSync(file, JSON.stringify(config)); };
  some({ folders: [folderOf("/work/other")], files: [] });
  const remote = join(home, "remote.git");
  renameSync(remote, `${remote}.away`);
  const view = await opened(undefined, { cwd: "/work/project" });
  await view.go(DOWN, ENTER);
  await until(() => row(view.shown(), "Each branch has its own"), () => view.shown().join("\n"));
  await view.go("`", "`");
  await until(() => row(view.shown(), "Sync all Pi sessions") && !row(view.shown(), "Reading the Pi sessions"), () => view.shown().join("\n"));
  const list = view.shown();
  assert.ok(says(list, "Only the sessions on this computer are listed, so you can choose all sessions or none. To choose some, choose “Try again” when Home can be read."), list.join("\n"));
  assert.ok(says(list, "/work/project (this project): none") && says(list, "/work/other: all"), list.join("\n"));
  assert.ok(!list.some((line) => line.includes("/work/") && (line.includes("[") || line.includes("›"))), `no box and nothing to open:\n${list.join("\n")}`);
  assert.ok(row(list, "Sync no Pi sessions") && row(list, "Try again"), list.join("\n"));
  await to(view, "Sync no Pi sessions");
  await view.go(ENTER);
  await until(() => !("sessions" in w.target()) && !row(view.shown(), "Sync no Pi sessions"), () => view.shown().join("\n"));
  // Readable again.
  renameSync(`${remote}.away`, remote);
  await to(view, "Try again");
  await view.go(ENTER);
  await until(() => /\[ \] \/work\/other\s+none/.test(row(view.shown(), "/work/other") ?? ""), () => view.shown().join("\n"));
  // The settings file broken while the page is open: said, never that the location was removed.
  writeFileSync(settingsPath(agentDir), "{broken");
  await to(view, "Sync all Pi sessions");
  await view.go(ENTER);
  await until(() => says(view.shown(), "cannot be read"), () => view.shown().join("\n"));
  assert.ok(!text(view.shown()).includes("This location was removed in another Pi window."), view.shown().join("\n"));
  await view.close();
});

test("the Sessions tab in Pi's own dialogs: a tab is a row to go to, and a project only opens", { skip: process.platform === "win32" }, async () => {
  sessionsWorld([]);
  writeSession(agentDir, "/work/project", 1, { says: ["first"] });
  const asked = [];
  const answers = ["Home", "Go to Sessions", "[ ] /work/project"];
  const ui = {
    notify: () => {},
    custom: async () => undefined,
    select: async (title, options) => {
      asked.push({ title, options });
      const wanted = answers.shift();
      return wanted === undefined ? undefined : options.find((option) => option.startsWith(wanted));
    },
  };
  const { command } = loaded();
  await command.handler("", { hasUI: true, cwd: "/work/project", ui });
  const tab = asked.find((one) => one.options.some((option) => option.includes("Sync all Pi sessions")));
  assert.ok(tab, JSON.stringify(asked, null, 1));
  assert.ok(tab.options.includes("[ ] /work/project (this project): none"), JSON.stringify(tab.options));
  assert.equal(tab.options.some((option) => option.startsWith("Select several")), false);
  assert.ok(asked.some((one) => one.options.some((option) => option.startsWith("[ ] All sessions of this project"))), "the project opened");
});

/** Moves the cursor down to the row with `wanted`, in the list or in the actions below it. */
/** Whether the page waits for something: it takes no key then, and its keys end with "stop". */
const busy = (view) => /escape\S* stop\s*$/.test(view.shown().join("\n").trimEnd()) || view.shown().some((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] /.test(line));

async function to(view, wanted) {
  await until(() => !busy(view), () => view.shown().join("\n"));
  for (let i = 0; i < 40; i++) {
    if (view.shown().some((line) => line.trimStart().startsWith("→") && line.includes(wanted))) return;
    await view.go(i === 20 ? TAB : DOWN);
  }
  assert.fail(`no row with ${wanted}:\n${view.shown().join("\n")}`);
}

test("a folder location on this computer offers no Pi sessions: no tab bar, no Sessions", async () => {
  mkdirSync(target, { recursive: true });
  mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true });
  writeFileSync(join(agentDir, "pi-lot-pack/sync.json"), JSON.stringify({ v: 1, atStart: false, targets: { home: { type: "fs", label: "Home", options: { folder: target }, joined: [] } } }));
  const view = await opened();
  await view.go(DOWN, ENTER);
  const page = await until(() => row(view.shown(), "Remove this location") && view.shown(), () => view.shown().join("\n"));
  assert.ok(!text(page).includes("Sessions") && !text(page).includes("Sync all Pi sessions") && !row(page, "Sign in again"), page.join("\n"));
  await view.close();
});

/** Sets whether Home syncs sessions, as the settings file says. */
function updateConfigSessions(sessions) {
  const file = join(agentDir, "pi-lot-pack/sync.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  if (sessions) config.targets.home.sessions = true; else delete config.targets.home.sessions;
  writeFileSync(file, JSON.stringify(config));
}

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
  await view.go(LEFT);
  await until(() => row(view.shown(), "Sync now") && !busy(view), "back on the location's page");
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
  const page = command.handler("", { mode: "tui", hasUI: true, cwd: "/work/project", ui: { ...terminal.ui, setStatus: (key, value) => statuses.push([key, value]) } });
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
  await terminal.close(page);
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
