/**
 * Sync: Pi's settings and files, kept the same on the user's computers through a sync location (a folder, a Git
 * repository). `/sync` opens its page; `/sync now` syncs and says the result.
 *
 * When Pi starts, it syncs in the background, in a session someone sees (not a session without a UI, such as one an
 * extension runs in the background) and only at the start, not when a session is resumed or a new one begins. What
 * needs an answer waits, said in the status line, until the user opens /sync.
 */
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerCommand } from "../shared/command.ts";
import { loadConfig } from "./config.ts";
import { words } from "./copy.ts";
import { report } from "./report.ts";
import { settingsPath } from "./paths.ts";
import { summary, syncAll, type Outcome } from "./service.ts";

const SOURCE = "sync";

interface Context {
  hasUI?: boolean;
  ui: { notify(message: string, type?: "info" | "warning"): void; setStatus?(key: string, text: string | undefined): void };
}

/** The status line after a sync: what waits, what failed, or that files changed; nothing when all is done. */
function status(ctx: Context, outcomes: readonly Outcome[] | "failed"): void {
  let text: string | undefined = words.status.failed;
  if (outcomes !== "failed") {
    const { waiting, failed, changedHere } = summary(outcomes);
    text = waiting ? words.status.waiting(waiting) : failed ? words.status.failed : changedHere ? words.status.reload : undefined;
  }
  try { ctx.ui.setStatus?.(SOURCE, text); } catch { /* a session without a status line */ }
}

async function atStart(ctx: Context): Promise<void> {
  const agentDir = getAgentDir();
  const { config, unusable } = loadConfig(agentDir);
  if (unusable) { status(ctx, "failed"); return; }
  if (!config.atStart || !Object.keys(config.targets).length) return;
  try {
    const outcomes = await syncAll(agentDir, { now: new Date(), message: words.commitMessage });
    // Busy: another window syncs, and says its own result.
    if (outcomes === "unusable") status(ctx, "failed");
    else if (outcomes !== "busy") status(ctx, outcomes);
  } catch {
    status(ctx, "failed");
  }
}

export default function sync(pi: ExtensionAPI): void {
  registerCommand(pi, SOURCE, "sync", {
    description: words.commandHelp,
    // A whole choice offers nothing: with a list open, Pi's editor takes Enter to fill in the choice, not to run the command.
    getArgumentCompletions: (prefix: string) => ("now".startsWith(prefix) && prefix !== "now" ? [{ value: "now", label: "now", description: words.nowHelp }] : null),
    handler: async (args, ctx) => {
      const agentDir = getAgentDir();
      if (args.trim() !== "now" && !ctx.hasUI) {
        const { config } = loadConfig(agentDir);
        const labels = Object.values(config.targets).map((target) => target.label);
        ctx.ui.notify(labels.length ? words.sync.locations(labels) : words.sync.noLocations, "info");
        return;
      }
      if (args.trim() === "now") {
        const outcomes = await syncAll(agentDir, { now: new Date(), message: words.commitMessage });
        if (outcomes === "busy") { ctx.ui.notify(words.sync.busy, "warning"); return; }
        if (outcomes === "unusable") { ctx.ui.notify(words.sync.unusable(settingsPath(agentDir)), "warning"); return; }
        if (!outcomes.length) { ctx.ui.notify(words.sync.noLocations, "info"); return; }
        const said = report(outcomes);
        ctx.ui.notify(said.text, said.warning ? "warning" : "info");
        status(ctx, outcomes);
        return;
      }
      const { openSync } = await import("./pages.ts");
      const last = await openSync(ctx as never, agentDir, () => new Date());
      if (last) status(ctx, last);
    },
  });

  pi.on?.("session_start", (event, ctx) => {
    if (event.reason !== "startup" || !ctx.hasUI) return;
    void atStart(ctx);
  });
}
