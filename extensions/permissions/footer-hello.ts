/**
 * Whether Super Footer is drawing the footer. It says so on Pi's event bus at each session start (`super-footer:hello`, a
 * name of its public protocol, copied here so that neither extension imports the other). Where it draws, each part of the
 * permission status is a status of its own, which it shows as a module of its own; Pi's own footer joins statuses with
 * a space only, so there the parts stay one line. Most parts show only now and then: in answer to each hello, the footer
 * is told of them (`super-footer:status`), so that the user can place them before they show.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { text } from "./copy.ts";
import { STATUS_KEYS } from "./manifest.ts";

const HELLO = "super-footer:hello";
const STATUS = "super-footer:status";
/** An example of what each part says, in its own words. */
const SAMPLES: Record<keyof typeof STATUS_KEYS, string> = {
  delegate: text.status.delegate.answering(0),
  problems: text.status.problems([text.status.saveError]),
  reading: text.status.looking(["web_search"]),
  sandbox: text.status.sandbox,
};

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
    for (const [part, key] of Object.entries(STATUS_KEYS)) pi.events.emit(STATUS, { v: 1, key, sample: SAMPLES[part as keyof typeof STATUS_KEYS] });
    for (const listener of listeners) listener();
  });
  return { heard: () => heard, onHeard: (listener) => { listeners.push(listener); } };
}
