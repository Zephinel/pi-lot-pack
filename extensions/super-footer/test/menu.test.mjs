// The page of /super-footer and /super-footer preset: the real list view in the one view, on
// a modelled Pi screen, with the footer under it.
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ends, settled, until } from "../../../test/support/time.mjs";

import { initTheme } from "@earendil-works/pi-coding-agent";
import { parseColor } from "@earendil-works/pi-tui";
import { getEditorTheme } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";

import { piScreen } from "../../../test/permissions/support/pi-screen.mjs";
import { roomOf } from "../../shared/frame.ts";
import { words } from "../copy.ts";
import { SAMPLE } from "../preview.ts";
import superFooter from "../index.ts";
import { OTHERS } from "../modules/index.ts";
import { changes, EMPTY, PRESET_NAMES, PRESETS, restore, startCustom, use } from "../presets.ts";
import { MODULES } from "../modules/index.ts";
import { createSettingsStore, DEFAULTS, newMemory, parseSettings } from "../settings.ts";
import { settingsText } from "./settings-text.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

/** The concrete colors a Pi theme gives: without them the footer draws its one-line fallback. */
const COLORS = Object.fromEntries(["text", "muted", "dim", "accent", "success", "warning", "error", "selectedBg"].map((token, index) => [token, parseColor(`#${(0x404040 + index * 0x101010).toString(16)}`)]));
const DOWN = "\x1b[B";
const ENTER = "\r";
const ESC = "\x1b";
const SPACE = " ";
const strip = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
/** The line where `name` stands as a word of its own. */
const row = (lines, name) => lines.find((line) => new RegExp(`(^|[\\s\\]→>])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(line));

/** Super Footer in a Pi with a modelled screen; the footer is set and drawn as Pi would. */
function harness({ width = 100, rows = 40, statuses = new Map() } = {}) {
  try { initTheme(); } catch { /* already */ }
  const agentDir = temporarySync("super-footer-menu-");
  const file = join(agentDir, "pi-lot-pack", "super-footer.json");
  const handlers = new Map();
  const commands = new Map();
  const terminal = piScreen({ rows, width });
  const record = { footer: undefined, renders: 0 };
  terminal.ui.getEditorComponent = () => record.editor;
  // As Pi does: the slot is set, then the box is built from it at once.
  terminal.ui.setEditorComponent = (factory) => { record.editor = factory; record.box = factory?.({ requestRender() {}, terminal: { rows: 24, columns: 80 } }, getEditorTheme(), new KeybindingsManager()); };
  terminal.ui.getEditorText = () => record.box?.getText?.() ?? "";
  terminal.ui.setWidget = (_key, factory, options) => { record.widget = factory ? { placement: options?.placement } : undefined; };
  terminal.ui.setFooter = (factory) => {
    record.footer = factory({ requestRender: () => { record.renders += 1; }, terminal: { rows } }, { fg: (_tone, text) => text, getColorMode: () => "truecolor", colors: COLORS, appearance: "dark" }, {
      getGitBranch: () => null, getExtensionStatuses: () => statuses, onBranchChange: () => () => {},
    });
  };
  const ctx = {
    mode: "tui", hasUI: true, isProjectTrusted: () => true, cwd: agentDir, ui: terminal.ui,
    sessionManager: { getCwd: () => agentDir, getSessionId: () => "s1", getLeafId: () => "l", getEntries: () => [], getSessionName: () => undefined, getHeader: () => null },
    model: { id: "claude-opus-5-5", provider: "anthropic", reasoning: true, contextWindow: 200_000 },
    getContextUsage: () => ({ tokens: 1000, contextWindow: 200_000, percent: 0.5 }),
    modelRegistry: { isUsingOAuth: () => false },
  };
  superFooter({
    on: (name, handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: (name, command) => commands.set(name, command),
    exec: async () => ({ stdout: "", code: 1, killed: false, truncated: false }),
    getSettings: () => ({ packages: [] }),
    getThinkingLevel: () => "off",
  }, { agentDir: () => agentDir, nerdFound: () => false, remote: () => false });
  for (const handler of handlers.get("session_start") ?? []) handler({ reason: "startup" }, ctx);
  const command = commands.get("super-footer");
  return {
    file, ctx, terminal, record, command, handlers,
    write: (text) => { mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true }); writeFileSync(file, text); },
    saved: () => JSON.parse(readFileSync(file, "utf8")),
    notices: () => terminal.ui.notices,
    saw: (message) => terminal.saw(message),
    async open() {
      let closed = false;
      const page = command.handler("", ctx).finally(() => { closed = true; });
      await settled();
      const shown = () => terminal.shown().map(strip);
      const go = async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } return shown(); };
      const close = async () => { for (let i = 0; i < 4 && !closed; i++) { terminal.press(ESC); await settled(); } await ends(page, "the page"); await until(() => terminal.editorShown, "the view closed"); };
      return { go, shown, close };
    },
    // As Pi does on a session's end: the footer goes, and with it what it said.
    done: () => { for (const handler of handlers.get("session_shutdown") ?? []) handler({}, ctx); record.footer?.dispose?.(); rmSync(agentDir, { recursive: true, force: true }); },
  };
}

/** Whether the page says `text`, however its lines wrap: a long path in a sentence wraps it. */
const says = (lines, text) => lines.join(" ").replace(/\s+/g, " ").includes(text);

test("/super-footer offers check, web and preset, then the presets, each with what it does; nothing once one is typed in full", () => {
  const pi = harness();
  const complete = pi.command.getArgumentCompletions;
  assert.deepEqual(complete("").map((item) => item.value), ["check", "web", "preset "]);
  assert.deepEqual(complete("p").map((item) => item.value), ["preset "]);
  assert.deepEqual(complete("preset ").map((item) => item.label), [...PRESET_NAMES]);
  assert.deepEqual(complete("preset d").map((item) => item.value), ["preset detailed", "preset dashboard"]);
  for (const typed of ["", "preset "]) for (const item of complete(typed)) assert.ok(item.description, item.value);
  for (const typed of ["check", "web", "preset minimal", "x", "preset x"]) assert.equal(complete(typed), null, typed);
  pi.done();
});

test("each preset parses, has a place for other extensions' texts and the speed, and keeps its own changes", () => {
  const read = (document) => { const parsed = parseSettings(JSON.stringify(document), words); assert.ok(parsed.ok, parsed.why); return parsed.settings; };
  assert.deepEqual([DEFAULTS.use, DEFAULTS.customStarted], ["balanced", false]);
  for (const name of PRESET_NAMES) {
    const document = { glyphs: "nerd", mine: 1 };
    use(document, name);
    const settings = read(document);
    assert.equal(settings.use, name);
    assert.deepEqual([settings.rows, settings.skin, settings.effects], [PRESETS[name].rows, PRESETS[name].skin, PRESETS[name].effects]);
    assert.ok(settings.rows.some((one) => [...one.left, ...one.right].includes(OTHERS)), name);
    assert.ok(settings.rows.some((one) => [...one.left, ...one.right].includes("speed")), `${name}: speed`);
    // The font and keys it does not know are outside every preset.
    assert.deepEqual([settings.glyphs, document.mine], ["nerd", 1]);
  }
  // A change is the preset's in use, and stays with it while another is used.
  const document = {};
  changes(document).skin = "bracket";
  use(document, "dashboard");
  assert.equal(read(document).skin, "plain");
  changes(document).effects = { shimmer: false };
  use(document, "balanced");
  assert.equal(read(document).skin, "bracket");
  // Restore defaults takes back that preset's changes only.
  restore(document, "balanced");
  assert.equal(read(document).skin, "plain");
  assert.deepEqual(document.presets, { dashboard: { effects: { shimmer: false } } });
  // Custom from a preset as it is now, with its changes, then changed; restored, it is as it started, whatever
  // happens to the preset since. From nothing: `*` only.
  startCustom(document, "dashboard");
  assert.deepEqual([read(document).use, read(document).from, read(document).effects.shimmer, read(document).customStarted], ["custom", "dashboard", false, true]);
  changes(document).rows = [{ left: ["cwd"], right: ["*"] }];
  changes(document).effects = { shimmer: true };
  restore(document, "dashboard");
  restore(document, "custom");
  assert.deepEqual([read(document).rows, read(document).effects.shimmer], [PRESETS.dashboard.rows, false]);
  restore(document, "custom");
  assert.equal(read(document).effects.shimmer, false, "restored twice: still as it started");
  startCustom(document, undefined);
  assert.deepEqual([read(document).rows, read(document).from], [EMPTY.rows, undefined]);
});

test("a save keeps what else the file holds, is in use at once, and the next read is not a change from outside", () => {
  const dir = temporarySync("super-footer-save-");
  const file = join(dir, "super-footer.json");
  writeFileSync(file, settingsText({ palette: "nord", mine: { a: 1 } }));
  const store = createSettingsStore(file, words, undefined, newMemory());
  store.refresh();
  assert.equal(store.save((document) => { changes(document).skin = "bracket"; }).ok, true);
  assert.equal(store.current.skin, "bracket");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { mine: { a: 1 }, presets: { balanced: { palette: "nord", skin: "bracket" } } });
  assert.equal(store.refresh().changed, false);
  rmSync(dir, { recursive: true, force: true });
});

test("a save writes through a link and leaves it a link; a broken link is not replaced", () => {
  const dir = temporarySync("super-footer-link-");
  const target = join(dir, "synced.json");
  const file = join(dir, "super-footer.json");
  writeFileSync(target, "{}");
  symlinkSync(target, file);
  const store = createSettingsStore(file, words, undefined, newMemory());
  assert.equal(store.save((document) => { document.glyphs = "nerd"; }).ok, true);
  assert.ok(lstatSync(file).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(target, "utf8")).glyphs, "nerd");
  rmSync(target);
  const broken = store.save((document) => { document.glyphs = "unicode"; });
  assert.equal(broken.ok, false);
  assert.ok(lstatSync(file).isSymbolicLink());
  rmSync(dir, { recursive: true, force: true });
});

test("a save that would leave the file out of use, or overwrite one that is not JSON, writes nothing", () => {
  const dir = temporarySync("super-footer-bad-");
  const file = join(dir, "super-footer.json");
  const store = createSettingsStore(file, words, undefined, newMemory());
  writeFileSync(file, "{ mine");
  assert.deepEqual(store.save((document) => { document.glyphs = "nerd"; }), { ok: false, why: words.settings.notJson });
  assert.equal(readFileSync(file, "utf8"), "{ mine");
  writeFileSync(file, settingsText({ skin: "round" }));
  assert.equal(store.save((document) => { document.glyphs = "nerd"; }).ok, false);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { presets: { balanced: { skin: "round" } } });
  rmSync(dir, { recursive: true, force: true });
});

test("the page in the terminal is thin: the presets and Custom, the browser, the font, the commands and the check; Enter puts a preset in use and the page stays", async () => {
  const pi = harness();
  pi.write(settingsText({ mine: true }));
  const page = await pi.open();
  const first = page.shown();
  assert.ok(row(first, words.menu.title), first.join("\n"));
  for (const name of PRESET_NAMES) assert.ok(row(first, words.menu.presets[name].label), name);
  assert.ok(row(first, words.menu.customRow.label));
  assert.ok(row(first, words.web.row.label), "Open in browser");
  assert.ok(row(first, words.menu.check.label));
  assert.match(row(first, "Balanced"), new RegExp(`Balanced\\s+${words.menu.inUse}`));
  assert.match(row(first, "Nerd Font"), /Nerd Font\s+auto, off/, "guessed: none found in the test");
  // Layout, modules, looks, colors and effects are changed in the browser.
  for (const gone of ["Look", "Style", "Modules", "Layout", "Effects"]) assert.equal(row(first, gone), undefined, gone);
  assert.ok(first.some((line) => line.includes(words.menu.presets.balanced.help)), "the cursor on the one in use, its help shown");
  const renders = pi.record.renders;
  const dashboard = await page.go(DOWN, DOWN, ENTER);
  assert.ok(row(dashboard, words.menu.title), "the page stays");
  assert.match(row(dashboard, "Dashboard"), new RegExp(`Dashboard\\s+${words.menu.inUse}`));
  assert.deepEqual(pi.saved(), { mine: true, use: "dashboard" });
  assert.ok(pi.record.renders > renders, "the footer is drawn with the change");
  // The font is outside every preset: auto, then on, then off, then auto again.
  await reachRow(page, "Nerd Font");
  assert.match(row(await page.go(ENTER), "Nerd Font"), /Nerd Font\s+on/);
  assert.equal(pi.saved().glyphs, "nerd");
  assert.match(row(await page.go(ENTER), "Nerd Font"), /Nerd Font\s+off/);
  assert.equal(pi.saved().glyphs, "unicode");
  assert.match(row(await page.go(ENTER), "Nerd Font"), /Nerd Font\s+auto, off/);
  await page.close();
  assert.equal(pi.terminal.opened, 1);
  assert.ok(pi.terminal.editorShown);
  pi.done();
});

test("every page shows a preview of the footer for the settings in use, from sample data, and it changes with them", async () => {
  const pi = harness();
  pi.write(settingsText({ rows: [{ left: ["cwd", "git.branch"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  const page = await pi.open();
  const first = page.shown();
  const at = (lines, text) => lines.findIndex((line) => line.includes(text));
  assert.ok(at(first, SAMPLE.model.id) > at(first, words.menu.title), `the sample's model under the title:\n${first.join("\n")}`);
  assert.ok(at(first, SAMPLE.model.id) < at(first, words.menu.layout.input), "a row above the input box stands above it");
  assert.ok(at(first, words.menu.layout.input) < at(first, "72%"), "the footer's rows below it");
  const plainPreview = first.find((line) => line.includes(SAMPLE.model.id));
  const after = await page.go(ENTER, DOWN, DOWN, ENTER, ENTER);
  assert.notEqual(after.find((line) => line.includes(SAMPLE.model.id)), plainPreview, "drawn again in the new look");
  await page.close();
  pi.done();
});

test("each preset keeps its own changes when another is put in use", async () => {
  const pi = harness();
  pi.write(settingsText({ palette: "nord", hide: ["cost"] }));
  const page = await pi.open();
  await page.go(DOWN, DOWN, ENTER);
  assert.equal(pi.saved().use, "dashboard");
  // One row above the input box, two below it.
  assert.equal(pi.record.footer.render(100).filter(Boolean).length, 2, "the footer has the preset's rows below the input box");
  assert.equal(pi.record.widget?.placement, "aboveEditor", "and the one above it");
  await page.go(UP, UP, ENTER);
  assert.deepEqual([pi.saved().use, pi.saved().presets], ["balanced", { balanced: { palette: "nord", hide: ["cost"] } }], "Balanced kept its changes");
  await page.close();
  pi.done();
});

test("Custom starts from a preset as it is now, or from nothing; started, Enter puts it in use as it is", async () => {
  const pi = harness();
  pi.write(settingsText({ palette: "nord" }));
  const page = await pi.open();
  const start = await page.go(DOWN, DOWN, DOWN, ENTER);
  assert.ok(start.some((line) => line.includes(words.menu.startTitle)), start.join("\n"));
  assert.ok(row(start, words.menu.startEmpty.label));
  const back = await page.go(DOWN, ENTER);
  assert.ok(row(back, words.menu.title), "back on the first page");
  assert.deepEqual([pi.saved().use, pi.saved().presets.custom], ["custom", { from: "balanced", palette: "nord", start: { palette: "nord" } }], "with Balanced's changes");
  // Started, Custom is put in use as it is, not started again.
  await reachRow(page, words.menu.presets.balanced.label);
  await page.go(ENTER);
  assert.equal(pi.saved().use, "balanced");
  await reachRow(page, words.menu.customRow.label);
  const again = await page.go(ENTER);
  assert.ok(row(again, words.menu.title), again.join("\n"));
  assert.deepEqual([pi.saved().use, pi.saved().presets.custom], ["custom", { from: "balanced", palette: "nord", start: { palette: "nord" } }]);
  await page.close();
  pi.done();
});

test("the preview shows the session's own status texts, not a made-up one, and both it and the footer take a change at once", async () => {
  const statuses = new Map([["caveman", "caveman level: FULL"]]);
  const pi = harness({ statuses, rows: 60 });
  const page = await pi.open();
  const drawn = () => pi.terminal.shown().find((line) => line.includes("caveman level"));
  const before = { preview: drawn(), footer: pi.record.footer.render(100).find((line) => line.includes("caveman level")) };
  assert.ok(before.preview, `the status text is in the preview:\n${page.shown().join("\n")}`);
  assert.ok(!page.shown().some((line) => line.includes("tool set")), "no made-up status");
  // Another preset, another look: the preview and the footer both drawn in it.
  await page.go(DOWN, DOWN, ENTER);
  assert.notEqual(drawn(), before.preview, "the preview in the new look");
  assert.notEqual(pi.record.footer.render(100).find((line) => line.includes("caveman level")), before.footer, "the footer in the new look");
  await page.close();
  pi.done();
});

test("with a file that is not used, the page says so and a change is not saved over it", async () => {
  const pi = harness();
  pi.write("{ mine");
  const page = await pi.open();
  assert.ok(says(page.shown(), "is not used because"), page.shown().join("\n"));
  await page.go(DOWN, ENTER);
  assert.equal(readFileSync(pi.file, "utf8"), "{ mine");
  assert.ok(pi.saw(words.menu.notSaved(pi.file, words.settings.notJson)), "said in the page");
  await page.close();
  pi.done();
});

test("Check opens what the footer reads and shows", async () => {
  const pi = harness();
  const page = await pi.open();
  const check = await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(row(check, words.check.title), check.join("\n"));
  assert.ok(says(check, "so the default settings are in use."), check.join("\n"));
  assert.ok(row(await page.go(ESC), words.menu.presets.balanced.label));
  await page.close();
  pi.done();
});

test("/super-footer preset <name> puts the preset in use and says so; a wrong or missing name changes nothing", async () => {
  const pi = harness();
  pi.write(settingsText({ glyphs: "nerd" }));
  await pi.command.handler("preset minimal", pi.ctx);
  assert.equal(pi.notices().at(-1), words.notices.presetUsed("minimal"));
  assert.deepEqual(pi.saved(), { glyphs: "nerd", use: "minimal" });
  const drawn = pi.record.footer.render(100);
  assert.equal(drawn.length, 1);
  assert.match(strip(drawn[0]), /context 0\.5%.*claude-opus-5-5/, "the preset's row, not the one-line fallback");
  assert.doesNotMatch(strip(drawn[0]), /tokens|↑/);
  await pi.command.handler("preset loud", pi.ctx);
  assert.equal(pi.notices().at(-1), words.command.unknownPreset("loud", PRESET_NAMES));
  await pi.command.handler("preset", pi.ctx);
  assert.equal(pi.notices().at(-1), words.command.unknownPreset("", PRESET_NAMES));
  await pi.command.handler("check now", pi.ctx);
  assert.equal(pi.notices().at(-1), words.command.unknownArgument("check now"));
  assert.equal(parseSettings(readFileSync(pi.file, "utf8"), words).settings.use, "minimal");
  pi.done();
});

test("Commands shows only with commands of your own; a tick allows one in its own file, and the row counts them", async () => {
  const pi = harness();
  const none = await pi.open();
  assert.equal(row(none.shown(), "Commands"), undefined, "no commands, no row");
  await none.close();
  pi.write(settingsText({ custom: { k8s: { cmd: ["kubectl", "config", "current-context"], every: 30 } }, rows: [{ left: ["custom.k8s"], right: ["*"] }] }));
  const page = await pi.open();
  assert.match(row(page.shown(), "Commands"), /Commands\s+0 of 1 allowed/);
  const commands = await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  assert.ok(row(commands, words.menu.commandsTitle), commands.join("\n"));
  assert.match(row(commands, "custom.k8s"), /\[ \] custom\.k8s/);
  assert.match(row(commands, words.menu.askFirst.label), /Ask before a new command runs\s+on/, "ask is the default");
  const allowed = join(pi.file, "..", "super-footer-allowed.json");
  const before = pi.notices().length;
  assert.match(row(await page.go(SPACE), words.menu.askFirst.label), /\s+off/);
  // What the change makes the footer say is said here, in the page.
  assert.ok(pi.saw(words.notices.commandRuns("custom.k8s", "kubectl config current-context", 30)), "said in the page");
  assert.equal(pi.notices().length, before, "not in the chat");
  assert.equal(JSON.parse(readFileSync(allowed, "utf8")).mode, "notify", "the mode is kept with the allowed commands, not in the settings");
  assert.match(row(await page.go(SPACE), words.menu.askFirst.label), /\s+on/);
  const k8s = await page.go(DOWN);
  assert.ok(k8s.some((line) => line.includes(words.menu.commandHelp("kubectl config current-context", 30))));
  assert.match(row(await page.go(SPACE), "custom.k8s"), /\[x\] custom\.k8s/);
  assert.deepEqual(JSON.parse(readFileSync(allowed, "utf8")), { mode: "ask", commands: [["kubectl", "config", "current-context"]], seen: [["kubectl", "config", "current-context"]] });
  assert.equal(JSON.parse(readFileSync(pi.file, "utf8")).custom.k8s.cmd[0], "kubectl", "the settings file is not where the yes is kept");
  assert.match(row(await page.go(ESC), "Commands"), /Commands\s+1 of 1 allowed/);
  await page.close();
  pi.done();
});

// A file that holds valid JSON but not an object (`[]`) was said to be "not valid JSON or not
// writable". The notice says the choice was not saved, and no reason that was not checked.
test("an allowed-commands file that cannot be used: the choice is not saved, and no guessed reason is said", async () => {
  const pi = harness();
  pi.write(settingsText({ custom: { k8s: { cmd: ["kubectl", "config", "current-context"], every: 30 } }, rows: [{ left: ["custom.k8s"], right: ["*"] }] }));
  const allowed = join(pi.file, "..", "super-footer-allowed.json");
  writeFileSync(allowed, "[]");
  const page = await pi.open();
  await page.go(DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
  await page.go(SPACE);
  assert.equal(readFileSync(allowed, "utf8"), "[]", "not saved over");
  assert.ok(pi.saw(`That choice was not saved. Check ${allowed}, then try again.`), "said in the page");
  await page.close();
  pi.done();
});

test("pages are as tall as the footer leaves: it says its lines, whole under its own page; none under another extension's page", async () => {
  const pi = harness({ rows: 24 });
  pi.write(settingsText({ skin: "plain", join: { plain: "apart" }, rowGap: true, rows: [{ left: ["cwd"], right: [] }, { left: ["context"], right: [] }, { left: ["model"], right: ["*"] }] }));
  const page = await pi.open();
  const lines = pi.record.footer.render(100);
  assert.equal(lines.length, 5, "three rows and two blank lines");
  assert.match(lines.join(""), /\x1b\[48;/, "with their fills");
  // Pi keeps a line of the conversation and the blank line above the input box.
  assert.equal(roomOf({ terminal: { rows: 24 } }), 24 - 2 - 5);
  assert.ok(page.shown().length <= 17, `the page within its room: ${page.shown().length}`);
  await page.close();
  for (const handler of pi.handlers.get("ui_prompt_start") ?? []) handler({ kind: "custom" }, pi.ctx);
  assert.equal(roomOf({ terminal: { rows: 24 } }), 24 - 2, "another extension's page has the footer's lines");
  for (const handler of pi.handlers.get("ui_prompt_end") ?? []) handler({ kind: "custom" }, pi.ctx);
  pi.done();
  assert.equal(roomOf({ terminal: { rows: 24 } }), 24 - 2 - 3, "no footer says: Pi's own, three lines at most");
});

test("on a screen too short for the page and the whole footer, three rows under its own page go tight and without fills, so pills never touch", async () => {
  const pi = harness({ rows: 10 });
  pi.write(settingsText({ skin: "plain", join: { plain: "apart" }, rowGap: true, rows: [{ left: ["cwd"], right: [] }, { left: ["context"], right: [] }, { left: ["model"], right: ["*"] }] }));
  const page = await pi.open();
  const lines = pi.record.footer.render(100);
  assert.equal(lines.length, 3, "no blank lines");
  assert.doesNotMatch(lines.join(""), /\x1b\[48;/, "no fills");
  assert.equal(roomOf({ terminal: { rows: 10 } }), 5, "the page has what is left");
  await page.close();
  // Fill and a module's own block give way as the look's pills do.
  for (const over of [{ skin: "plain", fill: "solid" }, { skin: "bracket", fill: "soft" }, { skin: "plain", styles: { cwd: { block: "solid" }, model: { block: "soft", color: "red" } } }]) {
    const tight = harness({ rows: 10 });
    tight.write(settingsText({ rowGap: true, rows: [{ left: ["cwd"], right: [] }, { left: ["context"], right: [] }, { left: ["model"], right: ["*"] }], ...over }));
    const open = await tight.open();
    assert.doesNotMatch(tight.record.footer.render(100).join(""), /\x1b\[48;/, JSON.stringify(over));
    await open.close();
    assert.match(tight.record.footer.render(100).join(""), /\x1b\[48;/, `${JSON.stringify(over)}: back when it closes`);
  }
  const after = pi.record.footer.render(100);
  assert.equal(after.length, 5, "whole again when it closes");
  assert.match(after.join(""), /\x1b\[48;/);
  pi.done();
});

const UP = "\x1b[A";
/** Up or down a list to the row of `name`, where the cursor's mark is. */
async function reachRow(page, name) {
  let lines = await page.go();
  for (let tries = 0; tries < 40 && !/[→>]/.test(row(lines, name) ?? ""); tries++) {
    const mine = lines.findIndex((line) => /^\s*→/.test(line));
    lines = await page.go(lines.indexOf(row(lines, name)) < mine ? UP : DOWN);
  }
  assert.match(row(lines, name) ?? "", /[→>]/, lines.join("\n"));
  return lines;
}
