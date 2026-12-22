// The shared folder picker (extensions/shared/path-picker.ts) in the real list view and the one view, on a modelled Pi
// screen: going into folders and back, searching, choosing, typing a path, links, folders that cannot be read, and
// where it starts.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { piScreen } from "./permissions/support/pi-screen.mjs";
import { temporarySync } from "./support/temporary.mjs";
import { ends, settled, until } from "./support/time.mjs";

// The picker writes the home folder as ~: this test's own home.
const home = realpathSync(temporarySync("path-picker-"));
process.env.HOME = home;
const { pickPath } = await import("../extensions/shared/path-picker.ts");
const { hold } = await import("../extensions/shared/screen.ts");
const { dialogs } = await import("../extensions/shared/dialog.ts");

const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const TAB = "\t";
const LEFT = "\x1b[D";
const RIGHT = "\x1b[C";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
const row = (lines, text) => lines.find((line) => line.includes(text));
const text = (lines) => lines.join(" ").replace(/[│╭╮╰╯─›]/g, " ").replace(/\s+/g, " ");
/** The names in the list, in order, as drawn (the cursor's mark and the open mark taken away). */
const names = (lines) => lines.map((line) => line.replace(/[│╭╮╰╯─›→>]/g, "").trim()).filter(Boolean);

// home/
//   projects/  alpha/ (a.txt)  beta/  extra/  .hidden/  notes.md  .env
//   empty/
//   locked/      (cannot be read)
//   linked -> projects        broken -> nowhere        loop -> loop
//   sound.wav
const projects = join(home, "projects");
for (const folder of ["alpha", "beta", "extra", ".hidden"]) mkdirSync(join(projects, folder), { recursive: true });
writeFileSync(join(projects, "alpha", "a.txt"), "a");
writeFileSync(join(projects, "notes.md"), "n");
writeFileSync(join(projects, ".env"), "e");
mkdirSync(join(home, "empty"));
mkdirSync(join(home, "locked"));
symlinkSync(projects, join(home, "linked"));
symlinkSync(join(home, "nowhere"), join(home, "broken"));
symlinkSync(join(home, "loop"), join(home, "loop"));
writeFileSync(join(home, "sound.wav"), "w");
const canLock = process.platform !== "win32" && process.getuid?.() !== 0;
if (canLock) chmodSync(join(home, "locked"), 0o000);
test.after(() => { if (canLock) chmodSync(join(home, "locked"), 0o700); });

/** The picker in a flow of its own, as a page runs it. `go` presses keys and gives what is drawn after them. */
async function picking(options, { rows = 40 } = {}) {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows, width: 100 });
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const picked = pickPath(flow.context, options).finally(() => flow.end());
  await settled();
  const shown = () => terminal.shown().map(strip);
  const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
  const result = async () => { const path = await ends(picked, "the picker"); await until(() => terminal.editorShown, "the view closed"); return path; };
  return { go, shown, result, terminal };
}

/** Frames between the first and the last that showed something: none may be Pi's editor or an empty view. */
const gaps = (terminal) => {
  const first = terminal.frames.findIndex((frame) => !frame.editor);
  const last = terminal.frames.findLastIndex((frame) => !frame.editor);
  assert.ok(first !== -1 && last >= first, "the picker drew");
  return terminal.frames.slice(first, last + 1).filter((frame) => frame.editor || frame.empty).length;
};

test("folders come first, then files, and names with a dot last; a folder opens in place, and a file is chosen", async () => {
  const view = await picking({ title: "Pick a file", pick: "file", start: projects });
  const first = view.shown();
  assert.ok(text(first).includes("Pick a file Current folder: ~/projects"), first.join("\n"));
  const listed = names(first);
  const order = ["..", "alpha", "beta", "extra", ".hidden", "notes.md", ".env"].map((name) => listed.findIndex((line) => line === name || line.endsWith(` ${name}`)));
  assert.ok(order.every((at, i) => at !== -1 && (i === 0 || at > order[i - 1])), listed.join("\n"));
  assert.equal(row(first, "Use this folder"), undefined, "a file is wanted");
  const inside = await view.go(ENTER);
  assert.ok(text(inside).includes("~/projects/alpha"), inside.join("\n"));
  await view.go(ENTER);
  assert.equal(await view.result(), join(projects, "alpha", "a.txt"));
  assert.equal(view.terminal.opened, 1, "one view from the first folder to the last");
  assert.equal(gaps(view.terminal), 0);
});

test("what is typed to search one folder is not carried into the next; ← goes back with the cursor on the folder it came from", async () => {
  const view = await picking({ title: "Pick a folder", pick: "folder", start: projects });
  const searched = await view.go("/", "ext");
  assert.ok(row(searched, "extra") && !row(searched, "alpha"), searched.join("\n"));
  const inside = await view.go(ENTER);
  assert.ok(text(inside).includes("~/projects/extra"), inside.join("\n"));
  assert.ok(row(inside, "Use this folder") && !text(inside).includes("No matching items"), inside.join("\n"));
  // ← goes back one folder.
  const back = await view.go(LEFT);
  assert.ok(text(back).includes("~/projects "), back.join("\n"));
  // Enter on the row the cursor came back to opens extra again.
  const again = await view.go(ESC, ENTER);
  assert.ok(text(again).includes("~/projects/extra"), `${again.join("\n")}\nafter: ${back.join("\n")}`);
  await view.go(ESC, ESC, ESC);
  assert.equal(await view.result(), undefined);
});

test("← goes back one folder and Esc back to the first at once, each said in the keys; in a search ← moves in what is typed", async () => {
  const view = await picking({ title: "Pick a folder", pick: "folder", start: home });
  const first = text(view.shown());
  // In the first folder both close it: the keys say it once, as Esc.
  assert.ok(first.includes("type / to search") && /ctrl\+c close/.test(first) && !first.includes("←") && !first.includes("first page"), first);
  const deep = text(await view.go("/", "proj", ENTER, "/", "ext", ENTER));
  assert.ok(deep.includes("~/projects/extra") && deep.includes("← back one folder") && /ctrl\+c first page/.test(deep), deep);
  // In a search ← moves the cursor in what is typed: b goes before q, and the folder stays. The keys no longer offer it.
  const searching = text(await view.go("/", "q", LEFT, "b"));
  assert.ok(searching.includes("> bq") && searching.includes("~/projects/extra"), searching);
  assert.ok(searching.includes("No matching items") && !searching.includes("←") && /ctrl\+c close search/.test(searching), searching);
  // Esc closes the search, then goes back past ~/projects to the first folder at once, its search kept; there Esc
  // closes the search, then the picker.
  const firstAgain = text(await view.go(ESC, ESC));
  assert.ok(firstAgain.includes("Pick a folder Current folder: ~ ") && firstAgain.includes("close search"), firstAgain);
  await view.go(ESC, ESC);
  assert.equal(await view.result(), undefined);
  assert.equal(view.terminal.opened, 1, "one view, closed once");
});

test("← in the first folder goes back to the page that opened the picker, choosing nothing", async () => {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows: 40, width: 100 });
  const flow = hold({ mode: "tui", ui: terminal.ui });
  const picked = [];
  const page = dialogs(flow.context, { fresh: async () => undefined, seen: () => undefined });
  const visit = page.list(() => ({ title: "The page", items: [{ id: "pick", label: "Pick", opens: true, act: async () => { picked.push(await pickPath(flow.context, { title: "Pick a folder", pick: "folder", start: projects })); } }] })).finally(() => flow.end());
  const on = (said) => until(() => text(terminal.shown().map(strip)).includes(said), said);
  await on("The page");
  terminal.press(RIGHT);
  await on("Current folder: ~/projects ");
  assert.ok(text(terminal.shown().map(strip)).includes("← back escape/ctrl+c first page"), terminal.shown().join("\n"));
  terminal.press(LEFT);
  await on("The page");
  assert.deepEqual(picked, [undefined]);
  terminal.press(ESC);
  await ends(visit, "the page");
});

test("Use this folder chooses the folder shown; a folder picker lists no files", async () => {
  const view = await picking({ title: "Pick a folder", pick: "folder", start: projects });
  assert.equal(row(view.shown(), "notes.md"), undefined, view.shown().join("\n"));
  // The cursor starts on the first folder: Use this folder is the row above it, past `..`.
  await view.go("\x1b[A", "\x1b[A", ENTER);
  assert.equal(await view.result(), projects);
});

test("at root there is no `..` and no Use this folder; a folder outside root, as a typed one, has no `..` either", async () => {
  const view = await picking({ title: "Pick", pick: "either", start: projects, root: projects });
  const top = view.shown();
  const up = (lines) => lines.some((line) => line.replace(/[│›→>\s]/g, "") === "..");
  assert.ok(!up(top) && !row(top, "Use this folder"), top.join("\n"));
  await view.go(TAB, ENTER, home, ENTER);
  assert.equal(await view.result(), home, "a typed path is the caller's to check");
  const again = await picking({ title: "Pick", pick: "file", start: projects, root: projects });
  const opened = await again.go(TAB, ENTER, home, ENTER);
  assert.ok(text(opened).includes("Pick Current folder: ~ ") && !up(opened), opened.join("\n"));
  await again.go(ESC, ESC);
  assert.equal(await again.result(), undefined);
});

test("`..` opens the folder above, but not above root; an empty folder says so", async () => {
  const view = await picking({ title: "Pick", pick: "either", start: join(projects, "beta"), root: projects });
  const empty = view.shown();
  assert.ok(text(empty).includes("This folder is empty."), empty.join("\n"));
  // With nothing in the folder the cursor is on Use this folder, and `..` is below it.
  const up = await view.go(DOWN, ENTER);
  assert.ok(text(up).includes("~/projects "), up.join("\n"));
  assert.equal(names(up).find((line) => line.endsWith("..")), undefined, `no .. at root\n${up.join("\n")}`);
  await view.go(ESC, ESC, ESC);
  assert.equal(await view.result(), undefined);
});

test("links: one to a folder opens it, one to nothing or to itself is not listed", async () => {
  const view = await picking({ title: "Pick", pick: "either", start: home });
  const listed = view.shown();
  assert.ok(row(listed, "linked"), listed.join("\n"));
  assert.equal(row(listed, "broken"), undefined, listed.join("\n"));
  assert.equal(row(listed, "loop"), undefined, listed.join("\n"));
  const inside = await view.go("/", "linked", ENTER);
  assert.ok(text(inside).includes("~/linked") && row(inside, "alpha"), inside.join("\n"));
  await view.go(ESC, ESC, ESC);
  assert.equal(await view.result(), undefined);
});

test("a folder that cannot be read says so and the list stays", { skip: !canLock }, async () => {
  const view = await picking({ title: "Pick", pick: "either", start: home });
  const after = await view.go("/", "locked", ENTER);
  assert.ok(view.terminal.saw("~/locked could not be opened. Make sure that it exists and that you are allowed to read it."), "said in the list");
  assert.deepEqual(view.terminal.ui.notices, [], "not in the chat");
  // Above the keys, until the next key.
  const lines = after.map((line) => line.replace(/[│]/g, "").trim());
  const said = lines.findIndex((line) => line.startsWith("~/locked could not be opened."));
  const keys = lines.findIndex((line) => line.startsWith("↑↓ move"));
  assert.ok(said !== -1 && keys > said && lines.slice(said + 1, keys).every((line) => !/^→|^\.\.$/.test(line)), after.join("\n"));
  const gone = await view.go(DOWN);
  assert.ok(!text(gone).includes("could not be opened"), "gone after a key");
  // Its lines stay, empty: the list does not move.
  assert.equal(gone.length, after.length, `${after.join("\n")}\n---\n${gone.join("\n")}`);
  assert.ok(text(after).includes("Pick Current folder: ~ "), after.join("\n"));
  await view.go(ESC, ESC);
  assert.equal(await view.result(), undefined);
});

test("a start that is not there gives way to the nearest folder above it, without a word each time", async () => {
  const view = await picking({ title: "Pick", pick: "file", start: join(home, "Downloads", "none") });
  assert.ok(text(view.shown()).includes("Pick Current folder: ~ "), view.shown().join("\n"));
  assert.deepEqual(view.terminal.ui.notices, []);
  await view.go(ESC);
  assert.equal(await view.result(), undefined);
});

test("a start that is there but cannot be read gives way to the folder above it, and the user is told", { skip: !canLock }, async () => {
  const view = await picking({ title: "Pick", pick: "file", start: join(home, "locked") });
  assert.ok(text(view.shown()).includes("Pick Current folder: ~ "), view.shown().join("\n"));
  assert.ok(view.terminal.saw("~/locked could not be opened, so ~ is shown."), "said in the list");
  await view.go(ESC);
  assert.equal(await view.result(), undefined);
});

test("`..` back to the folder a folder was opened from goes back to its list: Esc then leaves at once, not through each folder visited", async () => {
  const view = await picking({ title: "Pick", pick: "folder", start: projects });
  // alpha has no folder in it: the cursor is on Use this folder, and `..` is below it.
  await view.go(ENTER);
  const back = await view.go(DOWN, ENTER);
  assert.ok(text(back).includes("~/projects ") && !text(back).includes("~/projects/alpha"), back.join("\n"));
  // The cursor came back to alpha: beta is the next row.
  const beta = await view.go(DOWN, ENTER);
  assert.ok(text(beta).includes("~/projects/beta"), beta.join("\n"));
  await view.go(DOWN, ENTER);
  await view.go(ESC);
  assert.equal(await view.result(), undefined, "one Esc leaves");
});

test("a typed path: dragged in quotes or with escaped spaces, or relative to the folder shown, `..` kept for the caller to resolve; Esc in the box goes back to the list", async () => {
  for (const [typed, expected] of [[`'${home}/My Sounds/a b.wav'`, join(home, "My Sounds", "a b.wav")], [`${home}/My\\ Sounds/a\\ b.wav`, join(home, "My Sounds", "a b.wav")], ["new-folder", join(projects, "new-folder")], ["~/x", join(home, "x")], ["../linked/..", `${projects}/../linked/..`]]) {
    const view = await picking({ title: "Pick", pick: "either", start: projects });
    const box = await view.go(TAB, ENTER);
    assert.ok(text(box).includes("Pick (a full path, or one in ~/projects)"), box.join("\n"));
    const listAgain = await view.go(ESC);
    assert.ok(row(listAgain, "alpha"), `Esc in the box goes back to the list\n${listAgain.join("\n")}`);
    // The cursor is still on Type a path.
    await view.go(ENTER, typed, ENTER);
    assert.equal(await view.result(), expected, typed);
  }
});

test("New folder… makes a folder in the folder shown and chooses it; a name that would make it elsewhere, or one taken, is said and the list stays", async () => {
  const place = join(home, "making");
  mkdirSync(join(place, "taken"), { recursive: true });
  const view = await picking({ title: "Pick a folder", pick: "folder", start: place });
  const box = await view.go(TAB, DOWN, ENTER);
  assert.ok(text(box).includes("Name of the new folder in ~/making") && text(box).includes("Pi settings"), box.join("\n"));
  await view.go("../elsewhere", ENTER);
  assert.ok(view.terminal.saw('../elsewhere cannot be a folder name because some computers do not allow it. Do not use / \\ : * ? " < > | or a dot at the end, or a name such as CON or NUL.'), view.shown().join("\n"));
  assert.equal(existsSync(join(place, "..", "elsewhere")), false);
  // Names that would make it elsewhere or none, or that Windows refuses or changes (a dot at the end it drops).
  for (const name of ["..", "...", "a\\b", "a:b", "what?", "notes.", "CON", "nul.txt", "Com1"]) {
    await view.go(ENTER, name, ENTER);
    assert.ok(view.terminal.saw(`${name} cannot be a folder name because`), name);
  }
  assert.deepEqual(readdirSync(place), ["taken"], "none of them was made");
  await view.go(ENTER, "x".repeat(300), ENTER);
  assert.ok(view.terminal.saw("The folder could not be created in ~/making because the name is too long."), view.shown().join("\n"));
  await view.go(ENTER, "taken", ENTER);
  assert.ok(view.terminal.saw("This folder already has an item named taken."), view.shown().join("\n"));
  // Nothing typed: the list stays, and nothing is said.
  const empty = await view.go(ENTER, ENTER);
  assert.ok(row(empty, "taken") && !/already has|could not|cannot be/.test(text(empty)), empty.join("\n"));
  await view.go(ENTER, "  My settings  ", ENTER);
  assert.equal(await view.result(), join(place, "My settings"));
  assert.ok(statSync(join(place, "My settings")).isDirectory());
  assert.deepEqual(view.terminal.ui.notices, [], "said in the list, not in the chat");
});

test("New folder… comes after Go to where there are shortcuts, and names close to refused ones are made", async () => {
  const place = join(home, "making-go");
  mkdirSync(place, { recursive: true });
  const view = await picking({ title: "Pick a folder", pick: "folder", start: place, shortcuts: [{ label: "Home", path: home }] });
  const first = await view.go(TAB);
  assert.ok(row(first, "→ Go to"), first.join("\n"));
  await view.go(DOWN, ENTER, "Con notes.v2", ENTER);
  assert.equal(await view.result(), join(place, "Con notes.v2"));
  assert.ok(statSync(join(place, "Con notes.v2")).isDirectory());
});

test("New folder… is there where a folder can be chosen, not where only a file can", async () => {
  const files = await picking({ title: "Pick a file", pick: "file", start: projects });
  assert.equal(row(files.shown(), "New folder"), undefined, files.shown().join("\n"));
  await files.go(ESC);
  assert.equal(await files.result(), undefined);
  const either = await picking({ title: "Pick", pick: "either", start: projects, root: projects });
  assert.ok(row(either.shown(), "New folder"), either.shown().join("\n"));
  await either.go(ESC);
  assert.equal(await either.result(), undefined);
});

test("New folder… in a folder that cannot be written in says so, and the list stays", { skip: !canLock }, async () => {
  const place = join(home, "read-only");
  mkdirSync(place);
  chmodSync(place, 0o500);
  try {
    const view = await picking({ title: "Pick a folder", pick: "folder", start: place });
    await view.go(TAB, DOWN, ENTER, "Pi settings", ENTER);
    assert.ok(view.terminal.saw("The folder could not be created in ~/read-only. Make sure that you are allowed to write there."), view.shown().join("\n"));
    await view.go(ESC);
    assert.equal(await view.result(), undefined);
  } finally { chmodSync(place, 0o700); }
});

test("a typed folder, where a file is wanted, opens that folder", async () => {
  const view = await picking({ title: "Pick", pick: "file", start: home });
  const opened = await view.go(TAB, ENTER, "projects/alpha", ENTER);
  assert.ok(text(opened).includes("~/projects/alpha") && row(opened, "a.txt"), opened.join("\n"));
  await view.go(ENTER);
  assert.equal(await view.result(), join(projects, "alpha", "a.txt"));
});

test("Go to lists the shortcuts and Type a path; a shortcut opens its folder", async () => {
  const view = await picking({ title: "Pick", pick: "folder", start: home, shortcuts: [{ label: "This project", path: projects }] });
  const places = await view.go(TAB, ENTER);
  assert.ok(row(places, "This project") && row(places, "Type a path"), places.join("\n"));
  assert.match(row(places, "This project"), /›/, "a shortcut opens a folder, as its mark says");
  const opened = await view.go(ENTER);
  assert.ok(text(opened).includes("~/projects"), opened.join("\n"));
  await view.go("\x1b[A", "\x1b[A", ENTER);
  assert.equal(await view.result(), projects);
});

test("Esc on the Go to page, and in a folder opened from it, goes back to the first folder at once; ← one step", async () => {
  const shortcuts = [{ label: "This project", path: projects }];
  // From a folder inside the first one: Go to says Esc goes to the first, and it closes every list between.
  const view = await picking({ title: "Pick", pick: "folder", start: home, shortcuts });
  await view.go("/", "proj", ENTER);
  const places = text(await view.go(TAB, ENTER));
  assert.ok(places.includes("Type a path") && /ctrl\+c first page/.test(places), places);
  const first = text(await view.go(ESC));
  assert.ok(first.includes("Pick Current folder: ~ "), first);
  await view.go(ESC, ESC);
  assert.equal(await view.result(), undefined);
  assert.equal(view.terminal.opened, 1, "one view, closed once");
  // ← on the Go to page goes back to the folder.
  const back = await picking({ title: "Pick", pick: "folder", start: home, shortcuts });
  const folder = text(await back.go(TAB, ENTER, LEFT));
  assert.ok(folder.includes("Pick Current folder: ~ ") && folder.includes("Use this folder"), folder);
  // A folder opened by Go to: Esc closes it and the Go to page, back to the folder it was opened from, the first.
  // The cursor is still on Go to.
  const deep = text(await back.go(ENTER, ENTER));
  assert.ok(deep.includes("~/projects") && /ctrl\+c first page/.test(deep), deep);
  const home2 = text(await back.go(ESC));
  assert.ok(home2.includes("Pick Current folder: ~ "), home2);
  await back.go(ESC);
  assert.equal(await back.result(), undefined);
});

test("Go to → Type a path types a path, relative to the folder shown", async () => {
  const view = await picking({ title: "Pick", pick: "folder", start: projects, shortcuts: [{ label: "Home", path: home }] });
  const places = await view.go(TAB, ENTER);
  assert.ok(row(places, "Home") && row(places, "Type a path"), places.join("\n"));
  await view.go(DOWN, ENTER, "alpha/", ENTER);
  assert.equal(await view.result(), join(projects, "alpha"), "the separator at the end is dropped");
});

test("without a screen, shortcuts are offered first, then the path is typed", async () => {
  const typedTitles = [];
  const ui = { notify() {}, select: async (_title, labels) => labels.at(-1), input: async (title) => { typedTitles.push(title); return "beta"; } };
  assert.equal(await pickPath({ mode: "rpc", ui }, { title: "Pick", pick: "folder", start: projects, shortcuts: [{ label: "Home", path: home }] }), join(projects, "beta"));
  assert.equal(typedTitles.length, 1);
  const chose = { ...ui, select: async (_title, labels) => labels[0] };
  assert.equal(await pickPath({ mode: "rpc", ui: chose }, { title: "Pick", pick: "folder", start: projects, shortcuts: [{ label: "Home", path: home }] }), home);
});

test("without a screen the path is typed, relative to where it starts", async () => {
  const asked = [];
  const ui = { notify() {}, select: async () => undefined, input: async (title) => { asked.push(title); return "alpha"; } };
  assert.equal(await pickPath({ mode: "rpc", ui }, { title: "Pick", pick: "folder", start: projects }), join(projects, "alpha"));
  assert.deepEqual(asked, ["Pick (a full path, or one in ~/projects)"]);
});

test("`..` above the start puts the cursor on the folder it came from; `..` in a folder opened by Go to goes back to the list it was opened from", async () => {
  const view = await picking({ title: "Pick", pick: "folder", start: join(projects, "beta"), shortcuts: [{ label: "Alpha", path: join(projects, "alpha") }] });
  // beta is empty: the cursor is on Use this folder, and `..` is below it.
  const above = await view.go(DOWN, ENTER);
  assert.ok(text(above).includes("~/projects "), above.join("\n"));
  const again = await view.go(ENTER);
  assert.ok(text(again).includes("~/projects/beta"), `the cursor was on beta\n${again.join("\n")}`);
  // Go to → Alpha from ~/projects/beta, then `..`: the folder above alpha, ~/projects, in a list of its own.
  await view.go(TAB, ENTER, ENTER);
  const parent = await view.go(DOWN, ENTER);
  assert.ok(text(parent).includes("~/projects ") && row(parent, "alpha"), parent.join("\n"));
  // Five lists, one in another: beta, ~/projects, beta, alpha, ~/projects. Esc goes back through each.
  await view.go(ESC, ESC, ESC, ESC, ESC);
  assert.equal(await view.result(), undefined);
});

test("Go to a folder inside the one shown, then `..`: back to the list it was opened from, and one Esc leaves", async () => {
  const view = await picking({ title: "Pick", pick: "folder", start: projects, shortcuts: [{ label: "Alpha", path: join(projects, "alpha") }] });
  await view.go(TAB, ENTER, ENTER);
  const back = await view.go(DOWN, ENTER);
  assert.ok(text(back).includes("~/projects ") && !text(back).includes("~/projects/alpha"), back.join("\n"));
  await view.go(ESC);
  assert.equal(await view.result(), undefined, "one Esc leaves");
});

test("pathFromInput: a path in the root folder has one separator; `~` is the home folder given; nothing but quotes is nothing typed", async () => {
  const { pathFromInput } = await import("../extensions/shared/paths.ts");
  assert.equal(pathFromInput("tmp", "darwin", "/"), "/tmp");
  assert.equal(pathFromInput("tmp", "darwin", "/a"), "/a/tmp");
  assert.equal(pathFromInput("~/tmp", "darwin", "/a", "/h"), "/h/tmp");
  assert.equal(pathFromInput("~", "darwin", "/a", "/h"), "/h");
  for (const typed of ['""', "''", '" "']) assert.equal(pathFromInput(typed, "darwin", "/a"), undefined, typed);
  // On Windows a drive's root keeps its separator, and the separator is Windows' own.
  assert.equal(pathFromInput("C:\\", "win32", "D:\\x"), "C:\\");
  assert.equal(pathFromInput("tmp", "win32", "D:\\"), "D:\\tmp");
  assert.equal(pathFromInput("tmp\\", "win32", "D:\\x"), "D:\\x\\tmp");
});

test("→ opens the folder the cursor is on and ← the one before; → on a file or on Use this folder does nothing, nor does ← in the first folder", async () => {
  const view = await picking({ title: "Pick", pick: "either", start: projects });
  assert.ok(row(view.shown(), "alpha").includes("→"), view.shown().join("\n"));
  assert.ok(text(await view.go(LEFT)).includes("Current folder: ~/projects "), "← in the first folder");
  assert.ok(text(await view.go(RIGHT)).includes("Current folder: ~/projects/alpha "), view.shown().join("\n"));
  const file = row(view.shown(), "a.txt");
  assert.ok(file.includes("→") && !file.includes("›"), file);
  assert.ok(text(await view.go(RIGHT)).includes("Current folder: ~/projects/alpha "), "→ on a file chooses nothing");
  await view.go("\x1b[A", "\x1b[A");
  assert.ok(row(view.shown(), "Use this folder").includes("→"), view.shown().join("\n"));
  assert.ok(text(await view.go(RIGHT)).includes("Current folder: ~/projects/alpha "), "→ on Use this folder chooses nothing");
  const before = await view.go(LEFT);
  assert.ok(text(before).includes("Current folder: ~/projects ") && row(before, "alpha").includes("→"), before.join("\n"));
  await view.go(ESC);
  assert.equal(await view.result(), undefined);
});
