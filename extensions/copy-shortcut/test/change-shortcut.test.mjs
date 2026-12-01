import assert from "node:assert/strict";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { until } from "../../../test/support/time.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

// The extension reads Pi's agent folder when it loads, and each test file runs in its own process. The agent folder is
// not under the home folder, as when `PI_CODING_AGENT_DIR` is set: the files must follow it.
const home = temporarySync("copy-shortcut-change-");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
const { default: extension } = await import("../index.ts");

const folder = join(home, "agent/pi-lot-pack");
const file = join(folder, "copy-shortcut.json");
mkdirSync(folder, { recursive: true });
test.after(() => rmSync(home, { recursive: true, force: true }));
test.beforeEach(() => rmSync(file, { force: true }));

function load() {
  let command;
  let key;
  extension({
    on() {},
    registerCommand(name, options) { command = { name, ...options }; },
    registerShortcut(shortcut) { key = shortcut; },
  });
  return { command, key };
}

async function type(answer) {
  const notices = [];
  const prompts = [];
  await load().command.handler("", {
    hasUI: true,
    ui: {
      input: async (title) => { prompts.push(title); return answer; },
      notify: (message, level) => notices.push({ message, level }),
    },
  });
  return { notices, prompts };
}

test("the command saves the typed shortcut, and the next load registers it", async () => {
  assert.equal(load().command.name, "copy-shortcut");
  const { notices, prompts } = await type(" Control + Shift + K ");
  assert.match(prompts[0], /\(now ctrl\+alt\+y\)/);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).shortcut, "ctrl+shift+k");
  assert.deepEqual(notices, [{ message: "Copy shortcut saved as ctrl+shift+k. Run /reload to use it.", level: "info" }]);
  assert.equal(load().key, "ctrl+shift+k");
});

test("the other settings in the file stay", async () => {
  writeFileSync(file, JSON.stringify({ shortcut: "ctrl+y", successMessage: "Copied", other: 1 }));
  await type("alt+k");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { shortcut: "alt+k", successMessage: "Copied", other: 1 });
});

test("a link to a synced file stays a link, and its target changes", async () => {
  const synced = join(home, "synced.json");
  writeFileSync(synced, JSON.stringify({ shortcut: "ctrl+y" }));
  symlinkSync(synced, file);
  await type("alt+k");
  assert.equal(lstatSync(file).isSymbolicLink(), true);
  assert.equal(JSON.parse(readFileSync(synced, "utf8")).shortcut, "alt+k");
});

test("a link to a missing file is not replaced", async () => {
  const missing = join(home, "missing.json");
  symlinkSync(missing, file);
  const { notices } = await type("alt+k");
  assert.equal(lstatSync(file).isSymbolicLink(), true);
  assert.equal(lstatSync(missing, { throwIfNoEntry: false }), undefined);
  assert.equal(notices[0].level, "warning");
});

for (const answer of [undefined, "", "   "]) {
  test(`no answer (${JSON.stringify(answer)}) changes nothing`, async () => {
    writeFileSync(file, JSON.stringify({ shortcut: "ctrl+y" }));
    const { notices } = await type(answer);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).shortcut, "ctrl+y");
    assert.deepEqual(notices, []);
  });
}

for (const answer of ["y", "meta+y", "ctrl+f1", "ctrl+escape"]) {
  test(`an unsupported shortcut (${answer}) changes nothing`, async () => {
    writeFileSync(file, JSON.stringify({ shortcut: "ctrl+y" }));
    const { notices } = await type(answer);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).shortcut, "ctrl+y");
    assert.deepEqual(notices, [{ message: `${answer} is not a supported shortcut. Nothing changed.`, level: "warning" }]);
  });
}

for (const content of ["{ broken", "[1]", "null"]) {
  test(`a file that holds ${content} is not overwritten`, async () => {
    writeFileSync(file, content);
    const { notices } = await type("alt+k");
    assert.equal(readFileSync(file, "utf8"), content);
    assert.equal(notices[0].level, "warning");
    // The file is readable and writable here, so no reason is said that was not checked.
    assert.equal(notices[0].message, `The shortcut was not saved. Check ${file}, then try again.`);
  });
}

test("in the terminal the box is drawn in the shared view, not by Pi's own dialog", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  const { piScreen } = await import("../../../test/permissions/support/pi-screen.mjs");
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows: 30, width: 100 });
  const done = load().command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui });
  await until(() => terminal.shown().join("\n").includes("Shortcut to copy the last agent message"), "the box is drawn");
  assert.equal(terminal.editorShown, false);
  for (const key of "alt+k") terminal.press(key);
  terminal.press("\r");
  await done;
  await until(() => terminal.editorShown, "the view closed");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).shortcut, "alt+k");
  assert.equal(terminal.opened, 1);
  assert.equal(terminal.editorShown, true);
});

test("a shortcut given with the command is saved without a question", async () => {
  const notices = [];
  await load().command.handler("alt+j", { hasUI: true, ui: { notify: (message) => notices.push(message), input: async () => { throw new Error("asked"); } } });
  assert.equal(JSON.parse(readFileSync(file, "utf8")).shortcut, "alt+j");
  assert.deepEqual(notices, ["Copy shortcut saved as alt+j. Run /reload to use it."]);
});

test("with no UI the command says what the shortcut is, and asks nothing", async () => {
  const notices = [];
  await load().command.handler("", { hasUI: false, ui: { notify: (message) => notices.push(message), input: async () => { throw new Error("asked"); } } });
  assert.deepEqual(notices, ["The shortcut that copies the last agent message is ctrl+alt+y."]);
});

test("a key that Pi keeps for itself is refused and named: Pi would skip it when it loads", async () => {
  const { setKeybindings, getKeybindings } = await import("@earendil-works/pi-tui");
  const { ExtensionRunner } = await import("../../../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/runner.js");
  const { KeybindingsManager } = await import("../../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js");
  const before = getKeybindings();
  /** Whether Pi itself, with these keybindings, would load the shortcut the file says. */
  const piLoads = (manager) => {
    const shortcuts = new Map([[load().key, { extensionPath: "copy-shortcut" }]]);
    const runner = { extensions: [{ shortcuts }], hasUI: () => true };
    return ExtensionRunner.prototype.getShortcuts.call(runner, manager.getEffectiveConfig()).size === 1;
  };
  try {
    for (const [userKeys, key] of [[{}, "ctrl+c"], [{ "app.clear": "alt+k" }, "alt+k"]]) {
      const manager = new KeybindingsManager(userKeys);
      setKeybindings(manager);
      writeFileSync(file, JSON.stringify({ shortcut: "ctrl+shift+k" }));
      const said = [];
      await load().command.handler(key, { hasUI: false, ui: { notify: (message, level) => said.push({ message, level }) } });
      assert.equal(JSON.parse(readFileSync(file, "utf8")).shortcut, "ctrl+shift+k", `${key}: nothing changed`);
      assert.equal(said[0].level, "warning");
      // Pi's name for the action (`app.clear`) is not the user's word.
      assert.equal(said[0].message, `${key} is already one of Pi's keys and cannot be used here. Nothing changed.`);
      assert.ok(piLoads(manager), "the shortcut kept is one Pi loads");
    }
    // Every key the command saves is one Pi loads, with Pi's default keybindings.
    const manager = new KeybindingsManager({});
    setKeybindings(manager);
    for (const key of ["ctrl+c", "ctrl+d", "ctrl+z", "ctrl+l", "ctrl+o", "ctrl+p", "ctrl+g", "ctrl+t", "escape", "enter", "alt+enter", "ctrl+k", "shift+tab", "ctrl+shift+k", "ctrl+alt+y"]) {
      writeFileSync(file, JSON.stringify({ shortcut: "ctrl+alt+y" }));
      await load().command.handler(key, { hasUI: false, ui: { notify() {} } });
      assert.ok(piLoads(manager), `${key}: saved as ${JSON.parse(readFileSync(file, "utf8")).shortcut}, and Pi loads it`);
    }
  } finally {
    setKeybindings(before);
  }
});
