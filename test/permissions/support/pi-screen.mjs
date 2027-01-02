// Pi's screen as far as the extension's views meet it (interactive-mode.js and pi-tui's tui.js, the 1.1.0 packages this
// repository installs): the editor's place holds one thing, a view opened with `ui.custom` or the editor; a view opened
// as an overlay goes over it. What has the keys is the last shown, and is told so (`focused`), as pi-tui's setFocus does;
// an overlay that closes gives the keys back to the overlay below it or to what is in the editor's place. A view in the
// editor's place that closes puts the editor back with the text it held when the view opened (`restoreEditor`); Pi's own
// dialogs, or another extension's, take the editor's place the same way (`other`). Pi draws right after it hands a key to
// what has the keys (`requestImmediateRender` in `handleInput`, on the next tick), and a moment after it is asked to
// (`requestRender`). Each frame is recorded: what was in the editor's place and on top, and the lines drawn. A frame
// asked for and not drawn yet is drawn when the frames are looked at (`saw`, `frames`), as Pi draws it before anything
// else can happen on the screen: what a test waited for in what is shown now cannot be ahead of the frames.
import { nextTurn, settled, tick, until } from "../../support/time.mjs";

const ESC = "\x1b";

const theme = { fg: (_color, text) => text, bold: (text) => text };

export function piScreen({ rows = 40, width = 100 } = {}) {
  const editor = { name: "editor", text: "", render: () => ["(editor)"], getText: () => editor.text, setText: (value) => { editor.text = value; } };
  const frames = [];
  const overlays = [];
  let place = editor;
  const screen = {
    focusedComponent: editor,
    terminal: { rows },
    requestRender() { ask(nextTurn); },
  };
  let opened = 0;
  /** Gives the keys to `component`, telling the one that had them, as pi-tui does. */
  const focus = (component) => {
    const was = screen.focusedComponent;
    if (was && "focused" in was) was.focused = false;
    screen.focusedComponent = component;
    if (component && "focused" in component) component.focused = true;
  };
  /** The frames asked for and not drawn yet. Looked at before they are drawn, they are drawn at once, as one. */
  const asked = new Set();
  const ask = (later) => { const one = {}; asked.add(one); later(() => { if (asked.delete(one)) draw(); }); };
  const drawAsked = () => { if (asked.size) { asked.clear(); draw(); } };
  function draw() {
    const top = overlays.at(-1) ?? place;
    const lines = top === editor ? [] : top.render(width);
    frames.push({ editor: place === editor && !overlays.length, lines, empty: top !== editor && !lines.length });
  }
  const ui = {
    custom(factory, options) {
      opened++;
      ui.opens.push(options);
      const saved = editor.text;
      return new Promise((resolve) => {
        let closed = false;
        let component;
        const done = (result) => {
          if (closed) return;
          closed = true;
          if (options?.overlay) {
            // Pi takes away the overlay on top, whichever it is (hideOverlay).
            const top = overlays.pop();
            if (screen.focusedComponent === top) focus(overlays.at(-1) ?? place);
          } else {
            place = editor;
            editor.text = saved;
            focus(editor);
          }
          screen.requestRender();
          resolve(result);
        };
        component = factory(screen, theme, {}, done);
        // As Pi does, the view takes its place once the factory has given it.
        void Promise.resolve().then(() => {
          if (closed) return;
          if (options?.overlay) {
            overlays.push(component);
            options.onHandle?.({ hide: () => { const at = overlays.indexOf(component); if (at === -1) return; overlays.splice(at, 1); if (screen.focusedComponent === component) focus(overlays.at(-1) ?? place); screen.requestRender(); } });
          } else place = component;
          focus(component);
          screen.requestRender();
        });
      });
    },
    getEditorText: () => editor.text,
    setEditorText: (value) => { editor.text = value; },
    /** What each `ui.custom` was opened with. */
    opens: [],
    notices: [],
    notify(message) { ui.notices.push(message); },
    // Pi's own dialogs: they would take the editor's place, which the tests here say must not happen.
    async select(title) { throw new Error(`Pi's own select was used: ${title}`); },
    async input(title) { throw new Error(`Pi's own input was used: ${title}`); },
    async confirm(title) { throw new Error(`Pi's own confirm was used: ${title}`); },
  };
  const press = (...keys) => { for (const key of keys) { screen.focusedComponent.handleInput?.(key); ask((work) => process.nextTick(work)); } };
  const shown = () => { const top = overlays.at(-1) ?? place; return top === editor ? [] : top.render(width); };
  return {
    ui, screen, editor,
    get frames() { drawAsked(); return frames; },
    get opened() { return opened; },
    /** A key, as Pi hands it to what has the keys, and the frame Pi draws right after. */
    press,
    /**
     * Closes an open page with Esc across async transitions and stops until both it and the view end.
     * Waits on real timers for the view's close delay, so tests that mock timers must reset them first.
     */
    async close(page) {
      let outcome;
      Promise.resolve(page).then(
        (value) => { outcome = { ok: true, value }; },
        (error) => { outcome = { ok: false, error }; },
      );
      await until(async () => {
        await Promise.resolve();
        if (outcome) return true;
        // A fixed count of Esc presses with settled() alone can finish while a page is still loading or stopping a
        // subprocess; keep pressing across polls until the page settles.
        for (let step = 0; step < 6 && !outcome; step++) {
          const before = shown().join("\n");
          press(ESC);
          await settled();
          if (outcome || shown().join("\n") === before) break;
        }
        return Boolean(outcome);
      }, () => `the page did not end:\n${shown().join("\n")}`);
      if (!outcome.ok) throw outcome.error;
      await until(() => place === editor && !overlays.length, "the view closed");
      return outcome.value;
    },
    /** Another extension's dialog in the editor's place, as Pi shows its own; what closes it puts the editor back. */
    other(name = "theirs") {
      const theirs = { name, render: () => [name] };
      place = theirs;
      focus(theirs);
      screen.requestRender();
      return () => { place = editor; focus(editor); screen.requestRender(); };
    },
    /**
     * Whether `message` (a text or a pattern) was drawn in a view, as a page shows what was said with `notify` above its keys: matched across
     * the lines it wraps onto, without the frame's borders.
     */
    saw(message) {
      drawAsked();
      const plain = (lines) => lines.join(" ").replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "").replace(/[│╭╮╰╯─]/g, " ");
      if (message instanceof RegExp) return frames.some((frame) => message.test(plain(frame.lines).replace(/\s+/g, " ")));
      const flat = (text) => text.replace(/\s/g, "");
      return frames.some((frame) => flat(plain(frame.lines)).includes(flat(message)));
    },
    /** What is drawn now. */
    shown,
    get editorShown() { return place === editor && !overlays.length; },
  };
}

export { tick };
