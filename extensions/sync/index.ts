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
 *
 * `/sync session`, and its key, add this session to the sessions that sync with each location that syncs Pi sessions,
 * then send it at once.
 *
 * Each sync that changed files here says which on Pi's event bus (`protocol.ts`), from the one place that runs a sync:
 * the page gets it, and has no other.
 */
import { existsSync } from "node:fs";
import { basename } from "node:path";

import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerCommand } from "../shared/command.ts";
import { withSession } from "./choice.ts";
import { chosen, loadConfig, updateConfig } from "./config.ts";
import { words } from "./copy.ts";
import { CHANGED, createHandled, HANDLES, HELLO, VERSION, type ChangedMessage, type Handled } from "./protocol.ts";
import { report } from "./report.ts";
import { settingsPath } from "./paths.ts";
import { refreshLauncher } from "./launcher.ts";
import { deadlineAfter, folderOfFile, processPusher, retryAfter, type Pusher } from "./push.ts";
import { changedPaths, pushSessions, summary, syncAll, type Outcome, type Run } from "./service.ts";
import { folderOf } from "./sessions.ts";
import { stagedFor } from "./staging.ts";

const SOURCE = "sync";
/** The status line of Pi's sessions. */
const SESSIONS = "sync-sessions";
/** How long a push that found another sync running waits to try again. */
const RETRY_MS = 5_000;
/** How long Pi quitting waits for the last push. */
const QUIT_MS = 3_000;
/** The key of `/sync session`: not one of Pi's own, nor of another extension of this package. */
const SESSION_KEY = "ctrl+alt+s";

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

/**
 * The status line after a sync: what waits, what failed, or that files changed that need /reload; nothing when all is
 * done.
 */
function status(ctx: Context, outcomes: readonly Outcome[] | "failed", handled: Handled): void {
  let text: string | undefined = words.status.failed;
  if (outcomes !== "failed") {
    const { waiting, failed, reload } = summary(outcomes, handled.has);
    text = waiting ? words.status.waiting(waiting) : failed ? words.status.failed : reload ? words.status.reload : undefined;
  }
  try { ctx.ui.setStatus?.(SOURCE, text); } catch { /* a session without a status line */ }
}

/**
 * Adds this session to the sessions that sync with each location that syncs Pi sessions, then sends it, and says the
 * result. The push is the pusher's own, as after a turn: it keeps where pushes stand for the status line, and tries
 * again when another sync runs.
 */
async function syncThisSession(ctx: SessionContext): Promise<void> {
  const agentDir = getAgentDir();
  const file = ctx.sessionManager.getSessionFile();
  if (!file) { ctx.ui.notify(words.session.notSaved, "warning"); return; }
  const folder = folderOfFile(agentDir, file);
  if (!folder) { ctx.ui.notify(words.session.elsewhere, "warning"); return; }
  const path = `${folder}/${basename(file)}`;
  const { config, unusable } = loadConfig(agentDir);
  if (unusable) { ctx.ui.notify(words.sync.unusable(settingsPath(agentDir)), "warning"); return; }
  if (!Object.values(config.targets).some((target) => target.sessions)) { ctx.ui.notify(words.session.off, "warning"); return; }
  // Made on the file as it is now; the locations it was not chosen with yet, by name. A session already chosen, alone or
  // with its project or all sessions, leaves the choice as it is, so no list of sessions is needed, and nothing is written.
  const added: string[] = [];
  const saved = Object.values(config.targets).every((target) => !target.sessions || chosen(target.sessions, path)) ? "saved" : updateConfig(agentDir, (now) => ({
    ...now,
    targets: Object.fromEntries(Object.entries(now.targets).map(([id, target]) => {
      if (!target.sessions || chosen(target.sessions, path)) return [id, target];
      added.push(target.label);
      return [id, { ...target, sessions: withSession(target.sessions, path, true, new Map()) }];
    })),
  }));
  if (saved === "unusable") { ctx.ui.notify(words.sync.unusable(settingsPath(agentDir)), "warning"); return; }
  if (saved === "failed") { ctx.ui.notify(words.notSaved(settingsPath(agentDir)), "warning"); return; }
  // Pi writes the session's file with its first message; the turn that writes it sends it.
  if (!existsSync(file)) { ctx.ui.notify(words.session.nextTurn(added), "info"); return; }
  const pushed = await pusher().send(folder);
  if (pushed === "done") ctx.ui.notify(words.session.sent(added), "info");
  else ctx.ui.notify(pushed === "busy" ? words.session.busy(added) : words.session.failed(added), "warning");
}

async function atStart(ctx: Context, run: Run, handled: Handled): Promise<void> {
  const agentDir = getAgentDir();
  const { config, unusable } = loadConfig(agentDir);
  if (unusable) { status(ctx, "failed", handled); return; }
  // The script the shell's pi runs before Pi starts, for this Pi: an update of Pi removes the one before.
  if (Object.values(config.targets).some((target) => target.sessions)) void refreshLauncher(agentDir);
  if (!config.atStart || !Object.keys(config.targets).length) return;
  try {
    const outcomes = await run({ now: new Date(), message: words.commitMessage });
    // Busy: another window syncs, and says its own result.
    if (outcomes === "unusable") status(ctx, "failed", handled);
    else if (outcomes !== "busy") status(ctx, outcomes, handled);
  } catch {
    status(ctx, "failed", handled);
  }
}

export default function sync(pi: ExtensionAPI): void {
  // Subscribed at load, before any session starts: an extension that answers a hello is heard.
  const handled = createHandled();
  pi.events.on(HANDLES, (data) => handled.receive(data));
  pi.events.emit(HELLO, { v: VERSION });
  const run: Run = async (options) => {
    const outcomes = await syncAll(getAgentDir(), options);
    const paths = Array.isArray(outcomes) ? changedPaths(outcomes) : [];
    if (paths.length) pi.events.emit(CHANGED, { v: VERSION, paths } satisfies ChangedMessage);
    return outcomes;
  };

  registerCommand(pi, SOURCE, "sync", {
    description: words.commandHelp,
    // A whole choice offers nothing: with a list open, Pi's editor takes Enter to fill in the choice, not to run the command.
    getArgumentCompletions: (prefix: string) => {
      const offered = ([["now", words.nowHelp], ["session", words.sessionHelp]] as const)
        .filter(([value]) => value.startsWith(prefix) && value !== prefix)
        .map(([value, description]) => ({ value, label: value, description }));
      return offered.length ? offered : null;
    },
    handler: async (args, ctx) => {
      const agentDir = getAgentDir();
      if (args.trim() === "session") {
        await syncThisSession(ctx as SessionContext);
        await refresh?.();
        return;
      }
      if (args.trim() !== "now" && !ctx.hasUI) {
        const { config, unusable } = loadConfig(agentDir);
        if (unusable) { ctx.ui.notify(words.sync.unusable(settingsPath(agentDir)), "warning"); return; }
        const labels = Object.values(config.targets).map((target) => target.label);
        ctx.ui.notify(labels.length ? words.sync.locations(labels) : words.sync.noLocations, "info");
        return;
      }
      if (args.trim() === "now") {
        const outcomes = await run({ now: new Date(), message: words.commitMessage });
        if (outcomes === "busy") { ctx.ui.notify(words.sync.busy, "warning"); return; }
        if (outcomes === "unusable") { ctx.ui.notify(words.sync.unusable(settingsPath(agentDir)), "warning"); return; }
        // The sessions whose push failed: this sync may have pushed them, or their location may be gone or turned off.
        // Not where a location that syncs sessions failed in it again: a second try would only hold the lock.
        const { targets } = loadConfig(agentDir).config;
        if (!outcomes.some((outcome) => targets[outcome.id]?.sessions && (outcome.sessions ? outcome.sessions.error : outcome.error))) pusher().again();
        if (!outcomes.length) { ctx.ui.notify(words.sync.noLocations, "info"); return; }
        const said = report(outcomes, handled.has);
        ctx.ui.notify(said.text, said.warning ? "warning" : "info");
        status(ctx, outcomes, handled);
        await refresh?.();
        return;
      }
      const { openSync } = await import("./pages.ts");
      // Where this Pi is, marked in the list of sessions: its project, and its session once Pi keeps its file.
      const file = (ctx as SessionContext).sessionManager?.getSessionFile();
      const kept = folderOfFile(agentDir, file);
      const current = { folder: folderOf(ctx.cwd), ...(kept && file ? { session: `${kept}/${basename(file)}` } : {}) };
      const last = await openSync(ctx as never, agentDir, () => new Date(), { run, handled: handled.has }, undefined, current);
      if (last) status(ctx, last, handled);
      pusher().again();
      await refresh?.();
    },
  });

  pi.registerShortcut?.(SESSION_KEY as never, {
    description: words.sessionHelp,
    handler: async (ctx) => {
      await syncThisSession(ctx as SessionContext);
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
    if (event.reason === "startup") void atStart(ctx, run, handled).then(again);
  });
  pi.on?.("turn_end", (_event, ctx) => changed(ctx));
  pi.on?.("agent_settled", (_event, ctx) => changed(ctx));
  pi.on?.("session_shutdown", async (event) => {
    unwatch?.();
    unwatch = refresh = undefined;
    if (event.reason === "quit") await pusher().flush(deadlineAfter(QUIT_MS));
  });
}
