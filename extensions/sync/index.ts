/**
 * Sync: Pi's settings and files, kept the same on the user's computers through a sync location (a folder, a Git
 * repository). `/sync` opens its page; `/sync now` syncs and says the result.
 *
 * When Pi starts, it syncs in the background, in a session someone sees (not a session without a UI, such as one an
 * extension runs in the background) and only at the start, not when a session is resumed or a new one begins. What
 * needs an answer waits, said in the status line, until the user opens /sync.
 *
 * Pi's sessions, where this computer agreed to sync them with a location, are pushed after each turn and when Pi quits
 * (`push.ts`). A status line of their own says when a push waits or failed, and when a newer session of this project
 * from another computer waits for Pi's next start.
 */
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerCommand } from "../shared/command.ts";
import { loadConfig } from "./config.ts";
import { words } from "./copy.ts";
import { report } from "./report.ts";
import { settingsPath } from "./paths.ts";
import { refreshLauncher } from "./launcher.ts";
import { deadlineAfter, folderOfFile, processPusher, retryAfter, type Pusher } from "./push.ts";
import { pushSessions, summary, syncAll, type Outcome } from "./service.ts";
import { stagedFor } from "./staging.ts";

const SOURCE = "sync";
/** The status line of Pi's sessions. */
const SESSIONS = "sync-sessions";
/** How long a push that found another sync running waits to try again. */
const RETRY_MS = 5_000;
/** How long Pi quitting waits for the last push. */
const QUIT_MS = 3_000;

const pusher = (): Pusher => processPusher({
  push: (folders, signal) => pushSessions(getAgentDir(), folders, { message: words.commitMessage, signal }),
  later: retryAfter(RETRY_MS),
});

/** Marks the session's folder for a push, where Pi keeps the session in its own sessions folder. */
function changed(ctx: { sessionManager: { getSessionFile(): string | undefined } }): void {
  const folder = folderOfFile(getAgentDir(), ctx.sessionManager.getSessionFile());
  if (folder) pusher().mark(folder);
}

interface Context {
  hasUI?: boolean;
  ui: { notify(message: string, type?: "info" | "warning"): void; setStatus?(key: string, text: string | undefined): void };
}

type SessionContext = Context & { sessionManager: { getSessionFile(): string | undefined } };

/**
 * The status line of Pi's sessions: a push not done first, then a newer session of this project waiting in the staging.
 * Set only while `live` says that the session of `ctx` is still the one shown.
 */
async function sessionsStatus(ctx: SessionContext, live: () => boolean): Promise<void> {
  try {
    const state = pusher().state;
    const folder = folderOfFile(getAgentDir(), ctx.sessionManager.getSessionFile());
    const text = state === "failed" ? words.status.pushFailed
      : state === "waiting" ? words.status.pushWaiting
        : folder && await stagedFor(getAgentDir(), folder) ? words.status.newerSession : undefined;
    if (live()) ctx.ui.setStatus?.(SESSIONS, text);
  } catch { /* a session without a status line, or one that ended */ }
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
  // The script the shell's pi runs before Pi starts, for this Pi: an update of Pi removes the one before.
  if (Object.values(config.targets).some((target) => target.sessions)) void refreshLauncher(agentDir);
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
        // The sessions whose push failed: this sync may have pushed them, or their location may be gone or turned off.
        // Not where a location that syncs sessions failed in it again: a second try would only hold the lock.
        const { targets } = loadConfig(agentDir).config;
        if (!outcomes.some((outcome) => targets[outcome.id]?.sessions && (outcome.sessions ? outcome.sessions.error : outcome.error))) pusher().again();
        if (!outcomes.length) { ctx.ui.notify(words.sync.noLocations, "info"); return; }
        const said = report(outcomes);
        ctx.ui.notify(said.text, said.warning ? "warning" : "info");
        status(ctx, outcomes);
        await refresh?.();
        return;
      }
      const { openSync } = await import("./pages.ts");
      const last = await openSync(ctx as never, agentDir, () => new Date());
      if (last) status(ctx, last);
      pusher().again();
      await refresh?.();
    },
  });

  // The sessions status line of this session, with its own ctx only: Pi replaces it on `/new`, `/resume` and the like.
  // Set again after each push and each sync.
  let refresh: (() => Promise<void>) | undefined;
  let unwatch: (() => void) | undefined;
  pi.on?.("session_start", (event, ctx) => {
    if (!ctx.hasUI) return;
    unwatch?.();
    // Only while this is the session: a sync at the start, or the staging read, can end after it.
    const again: () => Promise<void> = refresh = () => sessionsStatus(ctx, () => refresh === again);
    unwatch = pusher().watch(() => void again());
    void again();
    if (event.reason === "startup") void atStart(ctx).then(again);
  });
  pi.on?.("turn_end", (_event, ctx) => changed(ctx));
  pi.on?.("agent_settled", (_event, ctx) => changed(ctx));
  pi.on?.("session_shutdown", async (event) => {
    unwatch?.();
    unwatch = refresh = undefined;
    if (event.reason === "quit") await pusher().flush(deadlineAfter(QUIT_MS));
  });
}
