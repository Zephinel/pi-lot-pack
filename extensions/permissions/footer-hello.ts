/**
 * Whether Super Footer is drawing the footer. It says so on Pi's event bus at each session start (`super-footer:hello`, a
 * name of its public protocol, copied here so that neither extension imports the other). Where it draws, each part of the
 * permission status is a status of its own, which it shows as a module of its own; Pi's own footer joins statuses with
 * a space only, so there the parts stay one line.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const HELLO = "super-footer:hello";

export interface FooterPresence {
  readonly heard: () => boolean;
  /** Called each time the footer says hello. */
  onHeard(listener: () => void): void;
}

/** Listens from now on: at load, as Super Footer's hello at a session start may come before this extension's session start. */
export function listenForFooter(pi: Pick<ExtensionAPI, "events">): FooterPresence {
  let heard = false;
  const listeners: (() => void)[] = [];
  pi.events.on(HELLO, () => {
    heard = true;
    for (const listener of listeners) listener();
  });
  return { heard: () => heard, onHeard: (listener) => { listeners.push(listener); } };
}
