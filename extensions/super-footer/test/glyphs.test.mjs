// Nerd Font characters guessed for `glyphs: "auto"`: the terminal brings the symbols, or a Nerd Font
// is installed; over SSH the fonts here are not the terminal's.
import assert from "node:assert/strict";
import test from "node:test";

import { compose } from "../compose.ts";
import { words } from "../copy.ts";
import { fontFolders, isNerdFontFile, nerdFontLikely, terminalHasSymbols } from "../glyphs.ts";
import { DEFAULTS, withGlyphs } from "../settings.ts";

test("Ghostty, WezTerm and kitty bring the symbols; other terminals do not say", () => {
  for (const env of [{ TERM_PROGRAM: "ghostty" }, { TERM_PROGRAM: "WezTerm" }, { TERM: "xterm-kitty" }, { KITTY_WINDOW_ID: "1" }, { GHOSTTY_RESOURCES_DIR: "/x" }, { WEZTERM_EXECUTABLE: "/x" }]) assert.ok(terminalHasSymbols(env), JSON.stringify(env));
  for (const env of [{}, { TERM_PROGRAM: "Apple_Terminal" }, { TERM_PROGRAM: "iTerm.app", TERM: "xterm-256color" }]) assert.equal(terminalHasSymbols(env), false, JSON.stringify(env));
});

test("a Nerd Font file is known by its name", () => {
  for (const name of ["MesloLGS NF Regular.ttf", "JetBrainsMonoNerdFont-Regular.ttf", "Hack Nerd Font Mono.otf", "SymbolsNerdFontMono-Regular.ttf", "FiraCode_NF.ttc"]) assert.ok(isNerdFontFile(name), name);
  for (const name of ["Menlo.ttc", "Inconsolata-Regular.ttf", "NFL.ttf", "SF-Mono.otf", "notes about Nerd Font.txt"]) assert.equal(isNerdFontFile(name), false, name);
});

test("the guess: the terminal first, then the fonts installed, which over SSH do not count", () => {
  const list = (found) => (folder) => (folder === "/home/me/Library/Fonts" ? found : []);
  assert.equal(nerdFontLikely({ HOME: "/home/me" }, "darwin", list(["Menlo.ttc"])), false);
  assert.equal(nerdFontLikely({ HOME: "/home/me" }, "darwin", list(["sub/MesloLGS NF Bold.ttf"])), true);
  assert.equal(nerdFontLikely({ HOME: "/home/me", SSH_CONNECTION: "1 2 3 4" }, "darwin", list(["MesloLGS NF Bold.ttf"])), false);
  assert.equal(nerdFontLikely({ HOME: "/home/me", SSH_CONNECTION: "1 2 3 4", TERM: "xterm-kitty" }, "darwin", list([])), true);
  assert.ok(fontFolders({ HOME: "/h" }, "linux").includes("/usr/share/fonts"));
});

test("auto is drawn as the guess has it; nerd and unicode as they say", () => {
  const capsule = { ...DEFAULTS, skin: "plain", join: { plain: "apart" }, rows: [{ left: ["cwd"], right: [] }] };
  const snapshot = { cwd: "/w", home: "/h", statuses: [], custom: new Map() };
  const ends = (settings) => compose(snapshot, settings, words, [])[0].left[0].forms.full.filter((piece) => piece.edge).length;
  assert.equal(capsule.glyphs, "auto");
  assert.deepEqual([ends(withGlyphs(capsule, true)), ends(withGlyphs(capsule, false)), ends(capsule)], [2, 0, 0], "read alone, auto is unicode");
  assert.equal(ends(withGlyphs({ ...capsule, glyphs: "unicode" }, true)), 0);
  assert.equal(ends(withGlyphs({ ...capsule, glyphs: "nerd" }, false)), 2);
});
