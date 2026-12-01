/**
 * The first-run guide. It does not open when Pi starts, where what the user types would answer it: a line under the editor says it is coming, and it asks once the user's first message is shown,
 * before the model is asked (on `input` the message was not shown yet and looked lost), or when
 * the user opens /permissions first.
 * Whether it is due is known only once the rules are read, so the guide is part of the loaded session: nothing can
 * ask it before. It runs once; whoever comes while it runs waits for the same run.
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { RulesStore } from "../../src/permissions/rules/store.ts";
import { text } from "./copy.ts";
import { hold } from "../shared/screen.ts";

export type Guide = (context: ExtensionContext) => Promise<void>;
const SETUP_LINE = "permissions-setup";

/** What the guide needs of the extension: the temporary folders are resolved when it is prepared. */
export interface GuideDependencies {
  rules: RulesStore;
  home: string;
  resolve: (path: string) => string;
  temporary: () => string[];
}

/** The guide of a session that can show it; at Pi's start, with the line that says it is coming. */
export async function prepareGuide(context: ExtensionContext, announce: boolean, projectRoot: string, { rules, home, resolve, temporary }: GuideDependencies): Promise<Guide> {
  const [{ folderChoices, runSetup }, { pagesOf }] = await Promise.all([import("./pages/setup.ts"), import("./pages/main.ts")]);
  const options = { rules, home, resolve, projectRoot, temporary: temporary() };
  // Only when it will ask something.
  if (announce && !rules.current().paused && folderChoices(context, options).length) {
    try { context.ui.setWidget?.(SETUP_LINE, [context.ui.theme?.fg?.("dim", text.setup.pending) ?? text.setup.pending], { placement: "belowEditor" }); } catch { /* no lines in this mode */ }
  }
  let running: Promise<void> | undefined;
  // While the saved settings cannot be used, an answer could not be saved: it waits until they can.
  return (asked) => (rules.current().paused ? Promise.resolve() : running ??= (async () => {
    try { asked.ui.setWidget?.(SETUP_LINE, undefined); } catch { /* no lines in this mode */ }
    // Stopping the turn closes the question: Pi waits for this before the request, and stopping waits for that.
    // One flow: each of its questions takes the place of the last.
    const shown = hold(asked);
    try { await runSetup(shown.context, pagesOf(shown.context, rules), { ...options, ...(asked.signal ? { signal: asked.signal } : {}) }); } finally { shown.end(); }
  })().catch(() => undefined));
}
