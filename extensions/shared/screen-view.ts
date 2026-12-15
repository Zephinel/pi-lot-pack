/**
 * Pi's own text box and list of answers, the components Pi draws for `ui.input`, `ui.select` and `ui.confirm`, drawn in
 * the extension's one view (`screen.ts`) instead of in a place of their own, so nothing flashes between them and what
 * comes before or after. Like the other views, this file may import UI modules; its callers do not.
 */
import { ExtensionInputComponent, ExtensionSelectorComponent } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

import type { Draw, Said } from "./screen.ts";
import { onStop } from "./stop.ts";

type Done = (result: string | undefined) => void;
/** Stopping what asked answers nothing, as Pi's own dialogs do. */
const stopped = (signal: AbortSignal | undefined, done: Done) => onStop(signal, () => done(undefined));

type Painter = { fg?(color: string, text: string): string } | undefined;
type Component = { render(width: number): string[]; handleInput?(data: string): void; invalidate?(): void; focused?: boolean };

/**
 * What was said before the box (`told`), drawn above it in the colors a list gives it, until the next key, as a list
 * shows it above its keys.
 */
function withTold(inner: Component, told: readonly Said[], theme: Painter): Component {
  if (!told.length) return inner;
  let lines: string[] = told.map((one) => (theme?.fg ? theme.fg(one.type === "warning" ? "warning" : one.type === "error" ? "error" : "accent", one.message) : one.message));
  const text = new Text("", 1, 0);
  return new Proxy(inner, {
    get(target, key) {
      if (key === "render") return (width: number) => { text.setText(lines.join("\n")); return [...(lines.length ? [...text.render(width), ""] : []), ...target.render(width)]; };
      if (key === "handleInput") return (data: string) => { lines = []; target.handleInput?.(data); };
      if (key === "invalidate") return () => { text.invalidate(); target.invalidate?.(); };
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(target, key, value) { return Reflect.set(target, key, value); },
  });
}

/**
 * Pi's text box. Pi takes a placeholder but does not draw it; its box is pi-tui's `Input`, which does, dimmed, while
 * nothing is typed. So the placeholder (an example of what to type) is given to that box here. With `secret`, such as
 * a password, the box draws a dot for each character typed; what is typed is unchanged. `text`: what the box starts
 * with, the cursor after it, so that a saved text is changed rather than typed again.
 */
export function input(title: string, placeholder: string | undefined, signal?: AbortSignal, told: () => readonly Said[] = () => [], secret = false, text?: string): Draw {
  return ((tui: never, theme: never, _keys: never, done: Done) => {
    stopped(signal, done);
    const component = new ExtensionInputComponent(title, placeholder, (value) => done(value), () => done(undefined), { tui, ...(text ? { initialValue: text } : {}) });
    const box = (component as unknown as { input?: { placeholder?: string; placeholderStyle?: (text: string) => string; value: string; render(width: number): string[] } }).input;
    if (placeholder && box) {
      box.placeholder = placeholder;
      const painter = theme as Painter;
      box.placeholderStyle = (text) => (painter?.fg ? painter.fg("dim", text) : text);
    }
    if (secret && box) {
      // One dot for each UTF-16 unit, so that the cursor, which counts them, stays where it was.
      const render = box.render.bind(box);
      box.render = (width) => {
        const typed = box.value;
        box.value = "•".repeat(typed.length);
        try { return render(width); } finally { box.value = typed; }
      };
    }
    return withTold(component as unknown as Component, told(), theme as Painter);
  }) as Draw;
}

export function select(title: string, options: string[], signal?: AbortSignal, told: () => readonly Said[] = () => []): Draw {
  return ((tui: never, theme: never, _keys: never, done: Done) => {
    stopped(signal, done);
    return withTold(new ExtensionSelectorComponent(title, options, (option) => done(option), () => done(undefined), { tui }) as unknown as Component, told(), theme as Painter);
  }) as Draw;
}
