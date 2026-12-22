/**
 * /sync continue: fetches this project's sessions from the locations, lists them, the latest first, and opens the one
 * chosen in this Pi. The list also has the project's sessions on a location that this computer does not sync them with:
 * one chosen of those is synced with it from then on, fetched, and opened. `named`: the session the hint names, which
 * is here already, and is opened without a list. What is typed in the input box stays typed.
 */
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

import { dialogs, type DialogContext, type Option } from "../shared/dialog.ts";
import { showThinking } from "../shared/prompt-view.ts";
import { hold } from "../shared/screen.ts";
import { onStop } from "../shared/stop.ts";
import { withSession } from "./choice.ts";
import { loadConfig, updateConfig } from "./config.ts";
import { words } from "./copy.ts";
import { settingsPath, sessionsFolder } from "./paths.ts";
import { arrivedIn } from "./place.ts";
import { folderOfFile } from "./push.ts";
import { sessionsLeft } from "./report.ts";
import { fetchSession, sessionsOfProject } from "./service.ts";
import { holdsSessions, projectSessions } from "./session-run.ts";
import { folderOf } from "./sessions.ts";

const nothingKept = { fresh: async () => undefined, seen: () => undefined };

/** The session chosen, `<folder>/<file>`, and whether it has another branch where one computer had gone on last. */
interface Chosen { readonly path: string; readonly split: boolean }

export async function continueSession(ctx: ExtensionCommandContext, agentDir: string, named: string | undefined): Promise<void> {
  const s = words.continue;
  const refuse = (text: string) => ctx.ui.notify(text, "warning");
  if (!ctx.hasUI) return refuse(s.noScreen);
  if (!ctx.isIdle()) return refuse(s.working);
  const { config, unusable } = loadConfig(agentDir);
  if (unusable) return refuse(words.sync.unusable(settingsPath(agentDir)));
  // A network folder that is not connected now still counts: the list says that it could not be reached.
  if (!Object.values(config.targets).some(holdsSessions)) return refuse(words.session.nowhere);
  const open = ctx.sessionManager.getSessionFile();
  const folder = open === undefined ? folderOf(ctx.cwd) : folderOfFile(agentDir, open);
  if (!folder) return refuse(s.elsewhere);

  const came = named === undefined ? undefined : await arrivedIn(agentDir, folder);
  const chosen: Chosen | undefined = came && came.path === named ? came : await choose(ctx, agentDir, folder, open && `${folder}/${basename(open)}`);
  if (!chosen) return;
  // A message sent, or a run an extension started, while the list was open.
  if (!ctx.isIdle()) return refuse(s.working);
  const draft = ctx.ui.getEditorText();
  await ctx.switchSession(join(sessionsFolder(agentDir), ...chosen.path.split("/")), {
    withSession: async (next) => {
      if (draft) next.ui.setEditorText(draft);
      if (chosen.split) next.ui.notify(s.split, "info");
    },
  });
}

async function choose(ctx: ExtensionCommandContext, agentDir: string, folder: string, current: string | undefined): Promise<Chosen | undefined> {
  const s = words.continue;
  const screen = hold(ctx as never) as unknown as { context: DialogContext; end(): void };
  try {
    let chosen: Chosen | undefined;
    const file = (path: string) => join(sessionsFolder(agentDir), ...path.split("/"));
    /** Does `work` with a wait the user can stop with Esc; `undefined` when it was stopped. */
    const waiting = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> => {
      const stop = new AbortController();
      const stopped = new Promise<undefined>((done) => { onStop(stop.signal, () => done(undefined)); });
      let close = (): void => undefined;
      showThinking(screen.context.ui as never, words.title, s.place, s.fetching, words.sync.stopKey, () => stop.abort(), (closing) => { close = closing; });
      try { return await Promise.race([work(stop.signal), stopped]); } finally { close(); }
    };
    const fetching = (signal: AbortSignal) => sessionsOfProject(agentDir, folder, { message: words.commitMessage, signal }, (path) => existsSync(file(path)));
    const fetch = () => waiting(fetching);
    const page = dialogs(screen.context, nothingKept);
    let got = await fetch();
    if (got === undefined) return undefined;
    /** The sessions fetched: whether another computer went on with it, and whether it has another branch. */
    const fetched = new Map<string, { ahead: boolean; split: boolean }>();
    /** This computer's sessions, then those only on a location that does not sync them with this computer. */
    const read = async () => {
      if (got !== undefined && got !== "busy") for (const one of got.exchanged.flatMap(({ sessions: result }) => result?.brought ?? [])) fetched.set(one.path, one);
      const came = await arrivedIn(agentDir, folder);
      if (came && !fetched.has(came.path)) fetched.set(came.path, { ahead: true, split: came.split });
      const here = await projectSessions(agentDir, folder);
      const unchosen = got === "busy" ? [] : got!.unchosen;
      const only = unchosen.filter((one) => !here.some((mine) => mine.path === one.path)).map((one) => ({ path: one.path, ...one.described }));
      return [...here, ...only].sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
    };
    let sessions = await read();
    /**
     * Opens `path`: one on a location that does not sync it with this computer comes here first, then syncs with it from
     * now on. One that could not come is said, and the list stays.
     */
    const open = async (path: string): Promise<"leave" | undefined> => {
      const ids = got === "busy" ? [] : got!.unchosen.find((one) => one.path === path)?.ids ?? [];
      if (ids.length) {
        // Fetched first, and chosen only once it is here: one that does not come changes nothing, and its row stays.
        const brought = await waiting((signal) => fetchSession(agentDir, ids, path, { message: words.commitMessage, signal }));
        if (brought === undefined) return undefined;
        if (brought === "busy") { screen.context.ui.notify(words.sync.busy, "warning"); return undefined; }
        if (got !== "busy") got = { ...got!, exchanged: brought };
        sessions = await read();
        if (!existsSync(file(path))) { screen.context.ui.notify(s.notFetched, "warning"); return undefined; }
        const saved = updateConfig(agentDir, (config) => ({
          ...config,
          targets: Object.fromEntries(Object.entries(config.targets).map(([id, target]) => [id, ids.includes(id) ? { ...target, sessions: withSession(target.sessions ?? { folders: [], files: [] }, path, true, new Map()) } : target])),
        }));
        if (saved !== "saved") { screen.context.ui.notify(saved === "unusable" ? words.sync.unusable(settingsPath(agentDir)) : words.notSaved(settingsPath(agentDir)), "warning"); return undefined; }
      } else if (!existsSync(file(path))) { screen.context.ui.notify(s.notFetched, "warning"); return undefined; }
      chosen = { path, split: fetched.get(path)?.split === true };
      return "leave";
    };
    await page.list(() => {
      const failed = got === "busy" ? [s.busy] : got!.exchanged.flatMap(({ label, error, sessions: result }) => [
        ...(error ? [s.failed(label, error)] : []),
        ...(result ? sessionsLeft(label, result) : []),
      ]);
      // Only those not here: one fetched whose choice was not saved is here, and opens as any other.
      const elsewhere = new Set(got === "busy" ? [] : got!.unchosen.filter((one) => !existsSync(file(one.path))).map((one) => one.path));
      return {
        title: s.title,
        ...(failed.length ? { status: failed } : {}),
        items: sessions.length ? sessions.map((one): Option => {
          const new_ = fetched.get(one.path)?.ahead === true;
          return {
            id: `session:${one.path}`,
            label: `${words.location.sessions.pick.sessionLabel(one.time, one.title, one.path === current)}${new_ ? s.newer : ""}`,
            description: new_ ? s.newerHelp : elsewhere.has(one.path) ? s.elsewhereHelp : s.help,
            act: () => open(one.path),
          };
        }) : [{ id: "none", label: s.none }],
        search: true,
        ...(failed.length ? {
          actions: [{
            id: "again", label: s.again.label, description: s.again.help,
            // The list is shown again with what came: waited for on it.
            act: async () => { const next = await page.wait(s.fetching, fetching, fetch); if (next !== undefined) { got = next; sessions = await read(); } },
          }],
        } : {}),
      };
    });
    return chosen;
  } finally { screen.end(); }
}
