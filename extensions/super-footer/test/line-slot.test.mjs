// The line on the input box through Pi's own slot: Pi 1.6.0's
// `setCustomEditorComponent` builds every box, so what Super Footer can know, and what a rebuild costs, are Pi's.
import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters as plain } from "node:util";

import { CustomEditor, initTheme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { InteractiveMode } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/interactive-mode.js";
import { getEditorTheme } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";

import { lineSlot } from "../editor-line.ts";

try { initTheme(); } catch { /* already */ }
const TUI = { terminal: { rows: 24, columns: 80 }, requestRender() {}, setFocus() {} };
const KEYS = new KeybindingsManager();
const MOVES = 5;
const WITHIN = 2000;

/** Pi's input box slot, as Pi keeps it, with a clock run by hand and a record of what Super Footer put in. */
function pi() {
  const blank = new CustomEditor(TUI, getEditorTheme(), KEYS);
  const host = { ui: TUI, keybindings: KEYS, defaultEditor: blank, editor: blank, editorContainer: { clear() {}, addChild() {} }, extensionDialogs: [], disposeActiveSelector() {} };
  const set = (factory) => InteractiveMode.prototype.setCustomEditorComponent.call(host, factory);
  let now = 0;
  const waiting = [];
  const ours = [];
  let look;
  const slot = {
    getEditorComponent: () => host.editorComponentFactory,
    setEditorComponent: (factory) => { ours.push(factory); set(factory); },
    getEditorText: () => host.editor.getText(),
  };
  const line = lineSlot(slot, {
    look: () => look, wanted: () => true, now: () => now, moves: MOVES, within: WITHIN,
    later: (work, ms) => { const timer = { at: now + ms, work }; waiting.push(timer); return timer; },
    cancel: (timer) => { const at = waiting.indexOf(timer); if (at >= 0) waiting.splice(at, 1); },
  });
  /** One frame Pi draws, and what it left to do after it. */
  const frame = () => {
    line.frame();
    for (const due of waiting.splice(0).filter((timer) => timer.at <= now)) due.work();
  };
  return {
    host, line, ours, frame,
    /** Another extension puts in its box. */
    put: set,
    box: () => host.editor,
    pass: (ms) => { now += ms; },
    working: (on) => { look = on ? { moving: true, frame: 0, mode: "truecolor" } : undefined; },
  };
}

/** A box another extension puts in whatever is there (a fixed factory), and one that builds the box before it inside. */
const fixed = (Box = CustomEditor) => (tui, theme, keys) => new Box(tui, theme, keys);
const wrapping = (inner) => (tui, theme, keys) => inner?.(tui, theme, keys) ?? new CustomEditor(tui, theme, keys);

test("Pi's own box: the line is put on once, and frames after it do not put it on again", () => {
  const p = pi();
  p.line.sync();
  assert.equal(p.ours.length, 1);
  for (let at = 0; at < 20; at += 1) p.frame();
  assert.equal(p.ours.length, 1);
  assert.equal(p.line.shown(), true);
});

test("an extension that builds the box before it inside: not put on again, so the chain does not grow by Super Footer", () => {
  const p = pi();
  p.line.sync();
  // It puts its box in again and again, each time around what is there (a wrapper that fights): it calls ours inside.
  for (let round = 0; round < 100; round += 1) { p.put(wrapping(p.host.editorComponentFactory)); p.frame(); }
  assert.equal(p.ours.length, 1, "never put on again");
  assert.equal(p.line.shown(), true, "the box shown was built with the line");
});

test("a box built around ours, then a fixed one in its place: the line goes on the fixed one, once", () => {
  const p = pi();
  p.line.sync();
  p.put(wrapping(p.host.editorComponentFactory));
  p.frame();
  assert.equal(p.ours.length, 1);
  p.put(fixed());
  p.frame();
  assert.equal(p.ours.length, 2, "put on the fixed box");
  assert.equal(p.line.shown(), true);
});

test("two boxes put in within one frame: judged after it, on the last one", () => {
  const p = pi();
  p.line.sync();
  p.put(wrapping(p.host.editorComponentFactory));
  p.put(fixed());
  p.frame();
  assert.equal(p.ours.length, 2);
  assert.equal(p.host.editorComponentFactory, p.ours[1]);
});

test("known limits: the same factory not calling ours the second time, and a box with no border lines, do not loop", () => {
  const p = pi();
  p.line.sync();
  let callInner = true;
  const sometimes = ((inner) => (tui, theme, keys) => (callInner ? inner(tui, theme, keys) : new CustomEditor(tui, theme, keys)))(p.host.editorComponentFactory);
  p.put(sometimes);
  callInner = false;
  p.put(sometimes);
  for (let at = 0; at < 10; at += 1) p.frame();
  assert.equal(p.ours.length, 1, "taken as there: the line may be missing, and nothing is put in again");
  // A box without Pi's border lines: there is nothing to draw on, and it is not built again and again.
  const q = pi();
  q.line.sync();
  q.put((tui, theme, keys) => { const box = new CustomEditor(tui, theme, keys); box.renderTopBorder = undefined; return box; });
  for (let at = 0; at < 10; at += 1) q.frame();
  assert.ok(q.ours.length <= 2, `${q.ours.length} times`);
  assert.equal(q.line.shown(), false);
});

test("C-01: another extension's box comes in while the user writes: the draft and the cursor stay, and the line comes once the box is empty", () => {
  const p = pi();
  p.line.sync();
  p.put(fixed());
  for (const key of "abcd") p.box().handleInput(key);
  p.box().handleInput("\x1b[D");
  p.box().handleInput("\x1b[D");
  const box = p.box();
  p.frame();
  assert.equal(p.ours.length, 1, "not put on over a draft");
  assert.equal(p.box(), box, "the same box");
  p.box().handleInput("X");
  assert.equal(p.box().getText(), "abXcd", "the cursor where it was");
  // Sent: the box is empty, and the line goes on it once.
  p.box().setText("");
  p.frame();
  assert.equal(p.ours.length, 2);
  assert.equal(p.line.shown(), true);
});

test("an extension that puts its box back each time: once each time the box is empty, then after a wait", () => {
  const p = pi();
  p.line.sync();
  const theirs = fixed();
  const fight = () => { if (p.host.editorComponentFactory !== theirs) p.put(theirs); };
  p.put(theirs);
  p.frame(); fight();
  for (let at = 0; at < 20; at += 1) p.frame();
  assert.equal(p.ours.length, 2, "once while the box stays empty");
  // The user writes and sends, again and again: once each time, until the trades come too close; then it waits.
  let puts = p.ours.length;
  for (let message = 0; message < 10; message += 1) {
    p.box().setText("x"); p.frame();
    p.box().setText(""); p.frame(); fight();
  }
  puts = p.ours.length - puts;
  assert.ok(puts < 10 && puts >= MOVES - 1, `${puts} times in 10 messages`);
  // After the wait it tries again (as now, it waits and then goes on).
  p.pass(WITHIN);
  p.box().setText("x"); p.frame();
  p.box().setText(""); p.frame();
  assert.equal(p.host.editorComponentFactory, p.ours.at(-1), "on again after the wait");
});

test("C-02: while Pi works only the line's own characters move; another extension's label on the bottom line stays as it drew it", () => {
  const label = (text) => `\x1b[35m${text}\x1b[39m`;
  class Outside extends CustomEditor { renderBottomBorder(width) { return `${this.borderColor("─".repeat(width - 4))}${label(" CMD")}`; } }
  class Inside extends CustomEditor { renderBottomBorder(width) { return this.borderColor(`${"─".repeat(width - 4)} CMD`); } }
  // As Pi's own example does it (`examples/extensions/modal-editor.ts`).
  class After extends CustomEditor { render(width) { const lines = super.render(width); lines[lines.length - 1] = `${truncateToWidth(lines.at(-1), width - 4, "")} CMD`; return lines; } }
  for (const [name, Box, kept] of [["a label beside the line", Outside, /\x1b\[35m CMD\x1b\[39m$/], ["a label the box colors as border", Inside, /[CMD]/], ["a label put on after drawing", After, / CMD$/]]) {
    const p = pi();
    p.put(fixed(Box));
    p.line.sync();
    p.working(true);
    const bottom = p.box().render(40).at(-1);
    assert.match(bottom, kept, `${name}: ${JSON.stringify(bottom)}`);
    assert.match(plain(bottom), /━+ CMD$/, `${name}: the line still drawn`);
    assert.ok((bottom.match(/38;2;/g) ?? []).length > 10, `${name}: in the moving colors`);
    assert.doesNotMatch(bottom, /38;2;[\d;]+m[CMD]/, `${name}: the label is not in the line's colors`);
  }
  // In the box's own color, the label is drawn by the box's color, not the line's.
  const p = pi();
  p.put(fixed(Inside));
  p.line.sync();
  p.box().borderColor = (text) => `<${text}>`;
  p.working(true);
  assert.match(p.box().render(40).at(-1), /<C><M><D>$/);
});

test("the slot of a session that ended does nothing more, and a new one works; taken off, another extension's box stays", () => {
  const p = pi();
  p.line.sync();
  p.put(fixed());
  p.line.frame();
  p.line.end();
  p.frame();
  assert.equal(p.ours.length, 1, "what it waited for went with it");
  const next = lineSlot({ getEditorComponent: () => p.host.editorComponentFactory, setEditorComponent: (factory) => { p.ours.push(factory); p.put(factory); }, getEditorText: () => p.box().getText() }, { look: () => undefined, wanted: () => true, now: () => 0, moves: MOVES, within: WITHIN, later: (work) => { work(); return {}; }, cancel() {} });
  next.sync();
  assert.equal(p.ours.length, 2, "the new session puts it on");
  // Turned off while another extension's box is on top of ours: theirs is not taken away.
  let off = false;
  const own = lineSlot({ getEditorComponent: () => p.host.editorComponentFactory, setEditorComponent: (factory) => { p.ours.push(factory); p.put(factory); } }, { look: () => undefined, wanted: () => !off, now: () => 0, moves: MOVES, within: WITHIN, later: (work) => { work(); return {}; }, cancel() {} });
  own.sync();
  const theirs = fixed();
  p.put(theirs);
  const count = p.ours.length;
  off = true;
  own.sync();
  assert.equal(p.ours.length, count, "nothing put in");
  assert.equal(p.host.editorComponentFactory, theirs);
});

test("turned on in the settings while the user writes: not put on over the draft, and put on once the box is empty", () => {
  const p = pi();
  p.box().setText("draft");
  p.line.sync();
  assert.equal(p.ours.length, 0);
  p.box().setText("");
  p.line.sync();
  assert.equal(p.ours.length, 1);
});

// Turned off and on again with the box empty, after the line had once been put on
// again, it stayed off until the user wrote something and cleared it. Off and on starts as at the session's start.
test("turned off and on again with the box empty: the line comes back at once", () => {
  let wanted = true;
  const p = pi();
  const line = lineSlot({ getEditorComponent: () => p.host.editorComponentFactory, setEditorComponent: (factory) => { p.ours.push(factory); p.put(factory); }, getEditorText: () => p.box().getText() }, { look: () => undefined, wanted: () => wanted, now: () => 0, moves: MOVES, within: WITHIN, later: (work) => { work(); return {}; }, cancel() {} });
  line.sync();
  p.put(fixed());
  line.frame();
  assert.equal(line.shown(), true, "put on again once");
  wanted = false;
  line.sync();
  assert.equal(line.shown(), false);
  wanted = true;
  line.sync();
  line.frame();
  assert.equal(line.shown(), true, "on again");
});

// A draft written in a box that had the line was not seen, so after the next message
// another extension's box did not get the line again.
test("a draft written while the line is there counts: after the next message, another box gets the line again", () => {
  const p = pi();
  p.line.sync();
  p.put(fixed());
  p.frame();
  assert.equal(p.ours.length, 2, "put on again once");
  p.box().setText("draft"); p.frame();
  p.box().setText(""); p.frame();
  p.put(fixed());
  p.frame();
  assert.equal(p.ours.length, 3, "a new empty box: put on again");
  assert.equal(p.line.shown(), true);
});

// A space in the box's border keeps the box's style, a background too.
test("the box's own style stays on what is not the line, a space included", () => {
  class Shaded extends CustomEditor { renderBottomBorder(width) { return this.borderColor(`${"─".repeat(width - 4)} CMD`); } }
  const p = pi();
  p.put(fixed(Shaded));
  p.line.sync();
  p.box().borderColor = (text) => `\x1b[44m${text}\x1b[49m`;
  p.working(true);
  const bottom = p.box().render(40).at(-1);
  for (const char of [" ", "C", "M", "D"]) assert.ok(bottom.includes(`\x1b[44m${char}\x1b[49m`), `${JSON.stringify(char)} keeps its background: ${JSON.stringify(bottom.slice(-80))}`);
});
