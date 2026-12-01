/**
 * Pi's own text box and list of answers, the components Pi draws for `ui.input`, `ui.select` and `ui.confirm`, drawn in
 * the extension's one view (`screen.ts`) instead of in a place of their own, so nothing flashes between them and what
 * comes before or after. Like the other views, this file may import UI modules; its callers do not.
 */
import { ExtensionInputComponent, ExtensionSelectorComponent } from "@earendil-works/pi-coding-agent";

import type { Draw } from "./screen.ts";
import { onStop } from "./stop.ts";

type Done = (result: string | undefined) => void;
/** Stopping what asked answers nothing, as Pi's own dialogs do. */
const stopped = (signal: AbortSignal | undefined, done: Done) => onStop(signal, () => done(undefined));

export function input(title: string, placeholder: string | undefined, signal?: AbortSignal): Draw {
  return ((tui: never, _theme: never, _keys: never, done: Done) => {
    stopped(signal, done);
    return new ExtensionInputComponent(title, placeholder, (value) => done(value), () => done(undefined), { tui });
  }) as Draw;
}

export function select(title: string, options: string[], signal?: AbortSignal): Draw {
  return ((tui: never, _theme: never, _keys: never, done: Done) => {
    stopped(signal, done);
    return new ExtensionSelectorComponent(title, options, (option) => done(option), () => done(undefined), { tui });
  }) as Draw;
}
