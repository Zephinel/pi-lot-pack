/**
 * The pages of /sync, drawn in one view by the shared dialogs: the main page (whether Pi syncs when it starts, the sync
 * locations), a location's page (in tabs: its branches, its items on or off for this computer, Pi's sessions), the
 * templates, and the questions a sync asks.
 * Adding a location is a few steps, each a page that keeps what was given on it: ← goes back one step, and Esc to
 * the first page, as anywhere. A computer
 * with no location yet starts there when it opens /sync.
 * Each page reads the settings file again when it draws; a location's list of items and branches are read from the
 * location when its page opens and after each change, and its sessions when their tab is first shown, because reading
 * them can take a moment.
 */
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join, sep } from "node:path";

import { openInBrowser } from "../shared/browser.ts";
import { copyToClipboard } from "../shared/clipboard.ts";
import { dialogs, type Acted, type DialogContext, type Option } from "../shared/dialog.ts";
import { showThinking } from "../shared/prompt-view.ts";
import { pickPath } from "../shared/path-picker.ts";
import { fromHome } from "../shared/paths.ts";
import { hold } from "../shared/screen.ts";
import { chosen, loadConfig, newTargetId, updateConfig, type PendingItem, type SessionChoice, type SyncConfig, type TargetConfig } from "./config.ts";
import { isNone, projectState, withAll, withProjects, withSession, type Listed } from "./choice.ts";
import { words } from "./copy.ts";
import { asSyncError, type Backend, type SyncErrorCode } from "./driver.ts";
import { isBranchName, usableUrl, knownBranch, listBranches, type Branches } from "./drivers/git.ts";
import { newBranch, removeBranch, startBranch, switchBranch, type Moved } from "./branches.ts";
import { findWay, firstConnect, forgetSignIn, httpsUrlOf, isSshAlias, keepSignIn, keyPage, newKey, oneLine, readRepository, runGit, saveToken, sshAliasesOf, sshNames, sshUrlOf, tokenPage, waysThrough, waysTo, type NotReached, type Reached, type Repository } from "./drivers/git-setup.ts";
import { realOf, refusedAt } from "./local.ts";
import { addItem, type Item, type Manifest } from "./manifest.ts";
import { anyCase, below, cleanPath, homePath, inHome, isOwn, joinKey, localPath, overlap, reservedKey, settingsPath } from "./paths.ts";
import { folderOptions, mountOf, networkMounts, unconnected, volumeOf, type Mount } from "./mounts.ts";
import { backendFor, targetFolder } from "./registry.ts";
import { connectShare, findServers, listShares, userOn, type Server } from "./servers.ts";
import { report } from "./report.ts";
import { removeFromManifest, fetchManifest, sameItem, type Answer } from "./run.ts";
import { changeTarget, removeTarget, type Outcome, type Run } from "./service.ts";
import { holdsSessions, listSessions, type ListedProject } from "./session-run.ts";
import { runsAsCode, setsPermissions, TEMPLATES, type Template } from "./templates.ts";

type UI = DialogContext["ui"] & {
  input(title: string, placeholder?: string, options?: { secret?: boolean }): Promise<string | undefined>;
  confirm(title: string, message: string): Promise<boolean>;
};

const nothingKept = { fresh: async () => undefined, seen: () => undefined };

/**
 * What of `items` another item already has, its id or its path: one added here before them, or one on the list (when
 * it could be read; a sync says it then). `undefined` when nothing.
 */
function takenBy(manifest: Manifest | undefined, pending: readonly PendingItem[], items: readonly PendingItem[]): "id" | "path" | undefined {
  for (const [at, one] of items.entries()) {
    for (const other of [...pending, ...items.slice(0, at)]) {
      if (other.id === one.id) return "id";
      if (overlap(anyCase(other.path), anyCase(one.path))) return "path";
    }
  }
  const next = manifest && addItem(manifest, items);
  return next && "taken" in next ? next.taken : undefined;
}
/** The folders of this computer that a cloud drive syncs, which a folder location is often in. */
function cloudFolders(): { label: string; path: string }[] {
  const home = homedir();
  const isFolder = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };
  const storage = join(home, "Library", "CloudStorage");
  let stored: string[] = [];
  try { stored = readdirSync(storage).filter((name) => !name.startsWith(".")).sort(); } catch { /* none */ }
  return [
    { label: words.addLocation.iCloud, path: join(home, "Library/Mobile Documents/com~apple~CloudDocs") },
    ...stored.map((name) => ({ label: name, path: join(storage, name) })),
    ...["Dropbox", "OneDrive"].map((name) => ({ label: name, path: join(home, name) })),
  ].filter((place) => isFolder(place.path));
}

/**
 * For /sync session where no location syncs Pi sessions yet: which of `locations` this session syncs with, with what it
 * means to send it there. `undefined` when the user went back.
 */
export async function askLocation(context: DialogContext, locations: readonly { readonly id: string; readonly label: string }[]): Promise<string | undefined> {
  const screen = hold(context as never) as unknown as { context: DialogContext; end(): void };
  try {
    return await dialogs(screen.context, nothingKept).ask(() => ({
      title: `${words.session.which}\n\n${words.session.whichSecrets}`,
      actions: locations.map((one) => ({ id: one.id, label: one.label })),
    }));
  } finally { screen.end(); }
}

/** Where this Pi is: its project (Pi's folder name) and its session (`<folder>/<file>`), marked in the list of sessions. */
export interface Current { readonly folder?: string; readonly session?: string }

/**
 * Opens /sync. Resolves to the outcome of the last sync it ran, if it ran one. It syncs only through `run`, which says
 * what changed; `handled` tells which changed files need no /reload.
 */
export async function openSync(context: DialogContext, agentDir: string, now: () => Date, syncs: { readonly run: Run; readonly handled: (path: string) => boolean }, find: typeof findServers = findServers, current: Current = {}): Promise<readonly Outcome[] | undefined> {
  const screen = hold(context as never) as unknown as { context: DialogContext & { ui: UI }; end(): void };
  const { ui } = screen.context;
  const page = dialogs(screen.context, nothingKept);
  const notify = (text: string, warning = false) => ui.notify(text, warning ? "warning" : "info");
  const saveError = (saved: "unusable" | "failed", fallback = words.notSaved(settingsPath(agentDir))) =>
    (saved === "unusable" ? words.sync.unusable(settingsPath(agentDir)) : fallback);
  const saving = (change: (config: SyncConfig) => SyncConfig): Acted => {
    const saved = updateConfig(agentDir, change);
    if (saved !== "saved") notify(saveError(saved), true);
  };
  const onOff = (on: boolean) => (on ? words.on : words.off);
  let last: readonly Outcome[] | undefined;

  /** Runs `work` with a wait the user can stop with Esc; `undefined` when it was stopped. */
  const waitFor = async <T>(message: string, place: string, work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> => {
    const stop = new AbortController();
    let close = (): void => undefined;
    showThinking(ui, words.title, place, message, words.sync.stopKey, () => stop.abort(), (closing) => { close = closing; });
    try {
      const result = await work(stop.signal);
      return stop.signal.aborted ? undefined : result;
    } finally { close(); }
  };
  /** Waits on the page from which what waits was chosen; with none open in the terminal's own view, on a page of its own. */
  const onPage = <T>(message: string, place: string, work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> =>
    page.wait(message, work, () => waitFor(message, place, work));

  /**
   * The questions of a sync, asked one after another: the answers by location and key. Esc or ← leaves the one shown and
   * those after it open; "Decide later", the one shown.
   */
  const askAll = async (outcomes: readonly Outcome[]): Promise<Map<string, Map<string, Answer>>> => {
    const q = words.questions;
    const questions = outcomes.flatMap(({ id, label, result }) => {
      const waiting = result?.waiting ?? [];
      const of = (about: typeof waiting, title: string, local: string, remote: string) => ({ id, keys: about.map((one) => one.key), title, local, remote });
      const goneThere = waiting.filter((one) => one.held && one.do === "delete-local");
      const goneHere = waiting.filter((one) => one.held && one.do === "delete-remote");
      return [
        ...(goneThere.length ? [of(goneThere, q.goneThere(goneThere.length, label), q.putAllBack(label, goneThere.length), q.removeAllHere(goneThere.length))] : []),
        ...(goneHere.length ? [of(goneHere, q.goneHere(goneHere.length, label), q.removeAllThere(label, goneHere.length), q.restoreAllHere(goneHere.length))] : []),
        ...waiting.filter((one) => !one.held).map((one) => {
          const path = one.path ?? one.key;
          return one.fields ? of([one], q.fields(path, label, one.fields), q.keepHereValues(one.fields.length), q.useThereValues(label, one.fields.length))
            : one.why === "deleted-here" ? of([one], q.deletedHere(path, label), q.removeThere(label), q.restoreHere)
              : one.why === "deleted-there" ? of([one], q.deletedThere(path, label), q.putBack(label), q.removeHere)
                : of([one], q.changedBoth(path, label), q.keepHere, q.useThere(label));
        }),
      ];
    });
    const answers = new Map<string, Map<string, Answer>>();
    for (const [{ id, keys }, answer] of await page.each(questions, ({ title, local, remote }) => ({ title, actions: [{ id: "local", label: local }, { id: "remote", label: remote }, { id: "later", label: q.later }] }))) {
      if (answer === "later") continue;
      const mine = answers.get(id) ?? new Map<string, Answer>();
      for (const key of keys) mine.set(key, answer as Answer);
      answers.set(id, mine);
    }
    return answers;
  };

  /**
   * Syncs, asks what waits, and syncs again with the answers. `reread`: what the page shows of the location, read again
   * once the sync is done, in the same wait: the page stays as it is until all of it is there, and then says how it went.
   */
  const syncNow = async (only?: string, reread?: (signal: AbortSignal) => Promise<void>): Promise<Acted> => {
    let answers: Map<string, Map<string, Answer>> | undefined;
    // The round before the questions: what it did (files changed here, items put on a list) is done, and the round
    // after them would not say so; when that round does not end, or fails, it is all there is.
    let first: readonly Outcome[] | undefined;
    for (;;) {
      let outcomes: Awaited<ReturnType<Run>> | undefined;
      await onPage(words.sync.working, "", async (signal) => {
        const ran = await syncs.run({ now: now(), message: words.commitMessage, signal, ...(only ? { only } : {}), ...(answers ? { answers } : {}) });
        // Stopped after this, only the reading was: the sync is done, and says how it went.
        if (signal.aborted) return;
        outcomes = ran;
        if (typeof ran !== "string" && (answers || !ran.some((one) => one.result?.waiting.length))) await reread?.(signal);
      });
      if (outcomes === undefined || outcomes === "busy" || outcomes === "unusable") {
        last = first ?? last;
        // What was written before it stopped, or by the round before the questions, is there.
        if (reread && (outcomes === undefined || first)) await onPage(words.location.loading, "", reread);
      }
      if (outcomes === undefined) { notify(words.sync.stopped, true); return; }
      if (outcomes === "busy") { notify(words.sync.busy, true); return; }
      if (outcomes === "unusable") { notify(words.sync.unusable(settingsPath(agentDir)), true); return; }
      if (!outcomes.length) { notify(words.sync.noLocations); return; }
      if (!answers) {
        const asked = await askAll(outcomes);
        if (asked.size) {
          answers = asked;
          first = outcomes;
          continue;
        }
        if (reread && outcomes.some((one) => one.result?.waiting.length)) await onPage(words.sync.working, "", reread);
      }
      const before = new Map((first ?? []).map((outcome) => [outcome.id, outcome.result]));
      const whole = outcomes.map((outcome): Outcome => {
        const earlier = before.get(outcome.id);
        if (!earlier) return outcome;
        // The round after the questions did nothing with this location: the first round's result is what happened.
        if (!outcome.result) return { ...outcome, result: earlier };
        const added = (earlier.added ?? 0) + (outcome.result.added ?? 0);
        return { ...outcome, result: { ...outcome.result, ...(added ? { added } : {}), changedHere: [...earlier.changedHere, ...outcome.result.changedHere] } };
      });
      last = whole;
      const said = report(whole, syncs.handled);
      notify(said.text, said.warning);
      return;
    }
  };

  /** What a sync would change, as a page of text. */
  /** Resolves to `quit` when Esc on what it shows goes back to the first page. */
  const preview = async (only?: string): Promise<Acted | "quit"> => {
    // Waited for on a page of its own: what it waits for is the page that it opens.
    const outcomes = await waitFor(words.sync.previewing, "", (signal) => syncs.run({ now: now(), message: words.commitMessage, signal, preview: true, ...(only ? { only } : {}) }));
    if (outcomes === undefined) return;
    if (outcomes === "busy") { notify(words.sync.busy, true); return; }
    if (outcomes === "unusable") { notify(words.sync.unusable(settingsPath(agentDir)), true); return; }
    const lines: string[] = [];
    for (const { label, result, error } of outcomes) {
      if (error) lines.push(words.sync.failed(label, error));
      for (const action of result?.planned ?? []) {
        const say = action.held ? words.sync.heldPlanned : words.sync.planned[action.do];
        if (say && action.do !== "same") lines.push(say(action.path ?? action.key, label));
      }
      for (const problem of result?.problems ?? []) lines.push(words.sync.problem(problem.side, problem.path, problem.why, label, true));
      if (result?.toAdd) lines.push(words.sync.wouldAdd(result.toAdd, label));
      for (const held of result?.held ?? []) lines.push(words.sync.held(held.path, label, true));
    }
    return page.list(() => ({ title: words.sync.plannedTitle, items: (lines.length ? lines : [words.sync.nothingPlanned]).map((label, at) => ({ id: `${at}`, label })) }));
  };

  /** Runs `work` with the location's driver, which is let go after it; or says why there is none. */
  const withBackend = async <T>(id: string, target: TargetConfig, work: (backend: Backend) => Promise<T>): Promise<T | "type" | "options"> => {
    const backend = backendFor(agentDir, id, target);
    if (typeof backend === "string") return backend;
    try { return await work(backend); } finally { await backend.dispose?.().catch(() => undefined); }
  };

  /** A location's list of items, read from it, or why it could not be read. */
  const fetchList = async (id: string, target: TargetConfig, signal: AbortSignal): Promise<{ manifest?: Manifest; error?: SyncErrorCode | "type" | "options" }> => {
    const read = await withBackend(id, target, (backend) => fetchManifest(backend, signal).then(({ manifest }) => ({ manifest }), (error: unknown) => ({ error: asSyncError(error).code })));
    return typeof read === "string" ? { error: read } : read;
  };

  /** Removes the item `itemId` from a location's list, and reads the list again in the same wait (`reread`); says what went wrong. */
  const removeFromList = async (id: string, target: TargetConfig, itemId: string, reread: (signal: AbortSignal) => Promise<void>): Promise<boolean> => {
    const remove = (signal: AbortSignal) => withBackend(id, target, (backend) => removeFromManifest(backend, itemId, signal).catch((error: unknown) => asSyncError(error).code));
    let result: Awaited<ReturnType<typeof remove>> | undefined;
    await onPage(words.location.removing, target.label, async (signal) => {
      const removed = await remove(signal);
      if (signal.aborted) return;
      result = removed;
      if (removed === "done") await reread(signal);
    });
    if (result === "type" || result === "options") { notify(words.sync.failed(target.label, result), true); return false; }
    if (result === "done") return true;
    if (result === "unusable") notify(words.location.unusableList, true);
    else if (result !== undefined) notify(words.sync.failed(target.label, result), true);
    return false;
  };

  /**
   * Keeps `items` on this computer as added to the location `id`: the next sync puts them on its list. Says why one
   * cannot be added (`taken`) before anything is kept; resolves to whether they were kept.
   */
  const addPending = (id: string, list: { manifest?: Manifest }, items: readonly PendingItem[]): boolean => {
    // Checked on the settings as they are now: another window may have added one meanwhile.
    let taken: "id" | "path" | undefined;
    let there = false;
    const saved = updateConfig(agentDir, (config) => {
      const now = config.targets[id];
      if (!now) return config;
      there = true;
      taken = takenBy(list.manifest, now.pending ?? [], items);
      return taken ? config : { ...config, targets: { ...config.targets, [id]: { ...now, pending: [...(now.pending ?? []), ...items] } } };
    });
    if (taken) { notify(words.location.taken[taken], true); return false; }
    if (saved !== "saved") notify(saveError(saved), true);
    return saved === "saved" && there;
  };

  const setJoined = (id: string, items: readonly Pick<Item, "id" | "path">[], on: boolean) => saving((config) => {
    const target = config.targets[id];
    if (!target) return config;
    const keys = items.map(joinKey);
    const joined = on ? [...new Set([...target.joined, ...keys])] : target.joined.filter((one) => !keys.includes(one));
    return { ...config, targets: { ...config.targets, [id]: { ...target, joined } } };
  });

  const itemHelp = (item: Pick<Item, "path" | "kind" | "include" | "json">) => (setsPermissions(item) ? words.location.permissionsHelp
    : item.json ? words.location.jsonHelp : words.location.itemHelp(item.kind, item.include));

  /** The items of a template, to add; what is added waits for the next sync. */
  const templatePage = async (id: string, list: { manifest?: Manifest }, template: Template): Promise<void> => {
    // On the list, or added here for the next sync.
    const inList = (path: string) => [...(list.manifest?.items ?? []), ...(loadConfig(agentDir).config.targets[id]?.pending ?? [])].some((item) => item.path === path);
    const here = (path: string) => existsSync(localPath(agentDir, path));
    const selected = new Set(template.items.filter((item) => !item.caution && here(item.path) && !inList(item.path)).map((item) => item.id));
    await page.list(() => ({
      title: words.templates.pageTitle(words.templates.names[template.id]!),
      items: template.items.map((item): Option => ({
        id: item.id, label: item.path, toggle: selected.has(item.id),
        ...(inList(item.path) ? { value: words.templates.already } : here(item.path) ? {} : { value: words.templates.notHere }),
        description: item.caution ? words.templates.caution : itemHelp(item),
        act: () => { if (inList(item.path)) return; if (!selected.delete(item.id)) selected.add(item.id); },
      })),
      actions: [{
        id: "add", label: words.templates.add(selected.size), description: words.templates.addHelp,
        act: async (): Promise<Acted> => {
          if (!selected.size) { notify(words.templates.noneSelected); return; }
          const items = template.items.filter((one) => selected.has(one.id)).map(({ caution: _caution, ...item }) => item);
          if (!addPending(id, list, items)) return;
          notify(words.location.added(items.map((item) => item.path)));
          return "leave";
        },
      }],
    }));
  };

  /**
   * Asks for files and folders and adds each as an item: after each, the folders open again where it
   * was, so that the next is near; ← or Esc there ends it. Nothing is written to the location until the next sync.
   */
  const addPaths = async (id: string, list: { manifest?: Manifest }): Promise<void> => {
    for (let start = agentDir; ;) {
      const picked = await pickPath(screen.context, { title: words.location.addPath.title, pick: "either", start, placeholder: words.location.addPath.placeholder });
      if (!picked) return;
      // Where it was added: a path that was not added leaves the folders where they were.
      if (!addPath(id, list, picked)) continue;
      start = dirname(picked);
    }
  };

  /**
   * Adds `picked` as an item: in the Pi folder by its path there, elsewhere in the home folder after `~/`, so that it is
   * the same path on every computer. Says why when it cannot be. Resolves to whether it was added.
   */
  const addPath = (id: string, list: { manifest?: Manifest }, picked: string): boolean => {
    const target = loadConfig(agentDir).config.targets[id];
    if (!target) return false;
    const say = (text: string) => { notify(text, true); return false; };
    // By the path as typed or chosen, else with the folders above it as they really are (`/var` is `/private/var`).
    const from = (root: string) => below(root, picked) ?? below(realOf(root), join(realOf(dirname(picked)), basename(picked)));
    const inPi = from(agentDir);
    if (inPi === "") return say(words.location.addPath.itself);
    const inHomeFolder = inPi === undefined ? from(homedir()) : undefined;
    if (inHomeFolder === "") return say(words.location.addPath.home);
    const rel = inPi ?? inHomeFolder;
    if (rel === undefined) return say(words.location.addPath.outside);
    const clean = cleanPath(rel.split(sep).join("/"));
    if (clean === undefined) return say(words.location.addPath.name);
    const path = inPi !== undefined ? clean : homePath(clean);
    if (!inHome(path) && isOwn(path)) return say(words.location.addPath.own);
    if (reservedKey(path)) return say(words.location.addPath.reserved);
    // Where it really is, through links: the same check as each sync makes.
    const refused = refusedAt(agentDir, path);
    if (refused) return say({ own: words.location.addPath.own, diagnostics: words.location.addPath.diagnostics, sessions: words.location.addPath.sessions, settings: words.location.addPath.settings, "pi-folder": words.location.addPath.intoPi }[refused]);
    let kind: Item["kind"];
    try { kind = statSync(localPath(agentDir, path)).isDirectory() ? "folder" : "file"; } catch { return say(words.location.addPath.missing(path)); }
    // Also the ids of entries the list leaves out: one of them would hold the new item back.
    const taken = new Set([...(list.manifest?.entries ?? []).map((entry) => (typeof entry === "object" && entry !== null && "id" in entry ? String(entry.id) : "")), ...(target.pending ?? []).map((item) => item.id)]);
    const base = basename(path).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "item";
    let itemId = base;
    for (let count = 2; taken.has(itemId); count++) itemId = `${base}-${count}`;
    if (!addPending(id, list, [{ id: itemId, path, kind }])) return false;
    notify(setsPermissions({ path }) ? `${words.location.added([path])} ${words.location.permissionsAdded}` : words.location.added([path]), setsPermissions({ path }));
    return true;
  };

  /**
   * The choice of sessions by location, as when its sessions were read and with what was changed here since. Another one in
   * the settings is another window's, which may have sessions that were not there to read.
   */
  const knownChoice = new Map<string, string>();
  const asKnown = (choice: SessionChoice | undefined) => JSON.stringify(choice === undefined || isNone(choice) ? null : choice);
  /** Saves a change to which sessions sync with the location `id`; whether it was saved. A choice of none is none. */
  const choose = (id: string, change: (choice: SessionChoice, target: TargetConfig) => SessionChoice): boolean => {
    let known: string | undefined;
    const saved = updateConfig(agentDir, (config) => {
      const target = config.targets[id];
      if (!target) return config;
      const now = target.sessions ?? withAll(false);
      const sessions = change(now, target);
      if (sessions === now) return config;
      // Made on another window's choice, the result is not known here either.
      if (knownChoice.get(id) === asKnown(target.sessions)) known = asKnown(sessions);
      return { ...config, targets: { ...config.targets, [id]: { ...target, sessions } } };
    });
    if (saved !== "saved") notify(saveError(saved), true);
    else if (known !== undefined) knownChoice.set(id, known);
    return saved === "saved";
  };
  /** Whether the location `id` still exists, or whether the settings file cannot be read or the location was removed. */
  const locationState = (id: string): { kind: "unusable" } | { kind: "removed" } | { kind: "ok"; target: TargetConfig } => {
    const { config, unusable } = loadConfig(agentDir);
    if (unusable) return { kind: "unusable" };
    const target = config.targets[id];
    return target ? { kind: "ok", target } : { kind: "removed" };
  };
  const goneNote = (kind: "unusable" | "removed") => (kind === "unusable" ? words.sync.unusable(settingsPath(agentDir)) : words.removed);
  const projectName = (project: ListedProject) => {
    const cwd = project.cwd?.trim();
    return `${words.location.sessions.pick.shown(cwd ? fromHome(cwd, homedir()) : project.folder)}${project.folder === current.folder ? words.location.sessions.pick.thisProject : ""}`;
  };

  /** A project's sessions in the list: all of them, then each one, the latest first. */
  const projectPage = async (id: string, label: string, project: ListedProject, listed: Listed): Promise<void> => {
    const p = words.location.sessions.pick;
    await page.list(() => {
      const state = locationState(id);
      if (state.kind !== "ok") return { title: projectName(project), items: [{ id: state.kind, label: goneNote(state.kind) }] };
      const choice = state.target.sessions ?? withAll(false);
      const whole = projectState(choice, project.folder, listed) === "all";
      return {
        title: projectName(project),
        items: [
          { id: "project-all", toggle: whole, label: p.projectAll.label, description: p.projectAll.help, act: () => { choose(id, (now) => withProjects(now, [project.folder], !whole, listed)); } },
          ...project.sessions.map((one): Option => ({
            id: `session:${one.path}`, toggle: chosen(choice, one.path),
            label: p.sessionLabel(one.time, one.title, one.path === current.session),
            description: one.here && one.there ? p.both(label) : one.here ? p.onlyHere(label) : p.onlyThere(label),
            act: () => { choose(id, (now) => withSession(now, one.path, !chosen(now, one.path), listed)); },
          })),
        ],
        search: true,
      };
    });
  };

  /**
   * What is chosen of the sessions of `projects`: the projects chosen whole, or some of their sessions. Nothing for a
   * location that syncs all sessions, where nothing was chosen one by one.
   */
  const selectionOf = (choice: SessionChoice | undefined, projects: readonly ListedProject[]) => (!choice || choice === true ? [] : projects.flatMap((project) => {
    const whole = choice.folders.includes(project.folder);
    const sessions = whole ? project.sessions : project.sessions.filter((one) => chosen(choice, one.path));
    return sessions.length ? [{ project, whole, sessions }] : [];
  }));

  /**
   * All that is chosen, in one list, to take some of it off: nothing is written until Save, and Cancel, ← or Esc leave the
   * choice as it was. Save takes off only what the user took off, from the choice as it is then; where that is no longer
   * what the page showed (`from`: the location as its sessions were read), it writes nothing and says so.
   */
  const selectionPage = async (id: string, label: string, from: string, projects: readonly ListedProject[], listed: Listed): Promise<void> => {
    const s = words.location.sessions.selection;
    const p = words.location.sessions.pick;
    const opened = selectionOf(loadConfig(agentDir).config.targets[id]?.sessions, projects);
    /** What is taken off, by its row: how to take it off the choice, or nothing where the choice no longer has it as shown. */
    type TakeOff = (choice: SessionChoice) => SessionChoice | undefined;
    const off = new Map<string, TakeOff>();
    let answered = false;
    const row = (rowId: string, takeOff: TakeOff, rest: Omit<Option, "id" | "toggle" | "act">): Option => ({
      id: rowId, toggle: !off.has(rowId), ...rest, act: () => { if (!off.delete(rowId)) off.set(rowId, takeOff); },
    });
    await page.list(() => {
      const state = locationState(id);
      if (state.kind !== "ok") return { title: s.title, items: [{ id: state.kind, label: goneNote(state.kind) }] };
      return {
        title: `${s.title}\n\n${s.help(label)}`,
        items: opened.flatMap(({ project, whole, sessions }) => {
          const group = projectName(project);
          if (whole) return [row(`project:${project.folder}`, (now) => {
            if (now === true) return undefined;
            if (now.folders.includes(project.folder)) return withProjects(now, [project.folder], false, listed);
            // Taken off by another window too, that is no change; single sessions of it that window chose were not shown.
            return now.files.some((path) => path.startsWith(`${project.folder}/`)) ? undefined : now;
          }, { group, label: p.projectAll.label, value: `${sessions.length}`, description: p.projectAll.help })];
          // Chosen with its whole project since, or with all sessions, it is not one to take off by itself.
          return sessions.map((one, at) => row(`session:${one.path}`, (now) => (projectState(now, project.folder, listed) === "all" ? undefined : withSession(now, one.path, false, listed)), {
            ...(at === 0 ? { group } : {}), label: p.sessionLabel(one.time, one.title, one.path === current.session),
            description: one.here && one.there ? p.both(label) : one.here ? p.onlyHere(label) : p.onlyThere(label),
          }));
        }),
        actions: [
          { id: "save", label: s.save.label, description: s.save.help, act: (): Acted => {
            if (off.size) {
              // The choice as saved, with what another window added to it since the page opened.
              let left: SessionChoice | undefined;
              // Not saved, which was said: the page stays, with what was taken off, to save again.
              if (!choose(id, (now, target) => {
                left = JSON.stringify(target.options) === from ? [...off.values()].reduce<SessionChoice | undefined>((choice, takeOff) => choice && takeOff(choice), now) : undefined;
                return left ?? now;
              })) return;
              notify(left === undefined ? s.changed : isNone(left) ? s.savedNone(label) : s.saved);
            }
            answered = true;
            return "leave";
          } },
          { id: "cancel", label: s.cancel.label, description: s.cancel.help, act: (): Acted => { answered = true; return "leave"; } },
        ],
        search: true,
      };
    }, { noBack: true });
    if (!answered && off.size) notify(s.notSaved, true);
  };

  /** A location's list of items and, for a Git repository, its branches, read in one wait; `undefined` when it was stopped. */
  type BranchesRead = { read: Branches; known: boolean } | { error: SyncErrorCode | "type" | "options" };
  /**
   * `opening`: before its page opens, on a waiting page of its own: what it waits for is that page, not the one it was
   * opened from. Afterwards on its page.
   */
  const readLocation = (id: string, target: TargetConfig, opening = false) => (opening ? waitFor : onPage)(words.location.loading, target.label, (signal) => locationNow(id, target, signal));
  const locationNow = async (id: string, target: TargetConfig, signal: AbortSignal) => {
    const url = target.type === "git" ? target.options.url ?? "" : undefined;
    const folder = targetFolder(agentDir, id);
    const [list, branches] = await Promise.all([
      fetchList(id, target, signal),
      url === undefined ? undefined : !usableUrl(url) ? ({ error: "options" } as BranchesRead) : Promise.all([listBranches(url, folder, signal), knownBranch(folder, String(target.options.branch ?? "main"), signal)])
        .then(([read, known]): BranchesRead => ({ read, known }), (error: unknown): BranchesRead => ({ error: asSyncError(error).code })),
    ]);
    return { list, branches };
  };

  /**
   * A location's page, in tabs: its branches (a Git repository), its items (configurations), and Pi's sessions (where the
   * location can hold them, or this computer chose some). Under each, the same actions: sync, preview, sign in, remove.
   * The items and the branches are read when the page opens and after each change; the sessions when their tab is first
   * shown. Just after the location is added (`added`), the page starts on the items, the items already on it are turned
   * on for this computer, except those that run as code and those outside the Pi folder, and the notice says so.
   */
  const locationPage = async (id: string, added = false): Promise<void> => {
    const first = loadConfig(agentDir).config.targets[id];
    if (!first) return;
    /**
     * The location's list and branches as last read: nothing when the read was stopped before the page opened. A read
     * stopped afterwards changes nothing, so what was read before stays.
     */
    let lastRead = await readLocation(id, first, true);
    const reread = async () => {
      const target = loadConfig(agentDir).config.targets[id];
      if (!target) return;
      lastRead = (await readLocation(id, target)) ?? lastRead;
    };
    /** The branch the actions of the branches' tab are for. */
    let picked = String(first.options.branch ?? "main");
    /**
     * The read of Pi's sessions here and on the location, for the location's options it was made with (`from`): `got`
     * stays empty while it reads (`done` ends when it is in), then `stopped` or what was read. Each read writes only into
     * its own, and only the tab that shows it is drawn again when it ends: one forgotten since writes where the page no
     * longer looks. `before`: what was read for the same options before, shown while it is read again.
     */
    type SessionsRead = { projects: readonly ListedProject[]; error?: SyncErrorCode } | { failed: SyncErrorCode | "type" | "options" } | "stopped";
    let sessions: { from: string; stop: AbortController; done: Promise<void>; got?: SessionsRead; before?: SessionsRead } | undefined;
    /** The sessions are to be read again: the read under way, if any, is stopped. */
    const forgetSessions = () => { sessions?.stop.abort(); sessions = undefined; };
    const listing = (target: TargetConfig, signal: AbortSignal) => withBackend(id, target, (backend) => listSessions(agentDir, backend, signal)).catch((error: unknown) => asSyncError(error).code);
    const asRead = (got: Awaited<ReturnType<typeof listing>>) => (typeof got === "string" ? { failed: got } : got);
    /** Stops a read of the sessions under way: it reads the same copy of the repository as what follows. */
    const stopReading = () => {
      if (!sessions || sessions.got) return;
      const { from, done, before } = sessions;
      forgetSessions();
      if (before) sessions = { from, stop: new AbortController(), done, got: before };
    };
    /** Runs `work`, which syncs or changes the location, with no read of the sessions beside it. */
    const readingStopped = async <T>(work: () => Promise<T>): Promise<T> => {
      const reading = sessions && !sessions.got;
      stopReading();
      const held = reading ? sessions : undefined;
      // Where it did not read them again, such as when another window syncs, the read that was stopped is still to do.
      try { return await work(); } finally { if (held && sessions === held) knownChoice.delete(id); }
    };
    /** Reads the location's list and branches again, in the wait of what changed them; stopped, what was read before stays. */
    const listAgain = async (signal: AbortSignal) => {
      const target = loadConfig(agentDir).config.targets[id];
      if (!target) return;
      const read = await locationNow(id, target, signal);
      if (!signal.aborted) lastRead = read;
    };
    /**
     * The same, and then the sessions, where the page has read them: one after the other, as both read the same copy of the
     * repository. The sessions read before never stay after this: those not read again, also as it was stopped, are read
     * when their tab is shown.
     */
    const readAgain = async (signal: AbortSignal) => {
      stopReading();
      await listAgain(signal);
      const target = loadConfig(agentDir).config.targets[id];
      const from = JSON.stringify(target?.options);
      knownChoice.set(id, asKnown(target?.sessions));
      const got = target && !signal.aborted && sessions?.from === from && sessions.got ? await listing(target, signal) : undefined;
      if (got === undefined || signal.aborted) forgetSessions();
      else sessions = { from, stop: new AbortController(), done: Promise.resolve(), got: asRead(got) };
    };
    /** Pi's own dialogs draw nothing again by themselves: there the sessions are read before the tab is shown. */
    const drawsAgain = screen.context.mode === "tui" && typeof ui.custom === "function";
    if (added) {
      const list = lastRead?.list ?? {};
      const found = list.manifest && !list.manifest.unusable ? list.manifest.items : [];
      // What another computer added outside the Pi folder, what runs as code, or what decides what Pi may do waits for the
      // user to turn it on.
      const outside = found.filter((item) => inHome(item.path));
      const permissions = found.filter((item) => !outside.includes(item) && setsPermissions(item));
      const code = found.filter((item) => !outside.includes(item) && !permissions.includes(item) && runsAsCode(item));
      const on = found.filter((item) => ![...outside, ...permissions, ...code].includes(item));
      if (on.length) setJoined(id, on, true);
      notify(found.length ? `${words.addLocation.addedShort(first.label)} ${words.addLocation.joined(on.length, first.label, code.length, outside.length, permissions.length)}` : words.addLocation.addedShort(first.label));
    }
    const t = words.location.tabs;
    const tabs = () => {
      const target = loadConfig(agentDir).config.targets[id];
      return [
        ...(first.type === "git" ? [{ id: "branch", label: t.branch }] : []),
        { id: "files", label: t.files },
        // Also a network folder that is not connected now: the tab says so.
        ...(holdsSessions(target ?? first) ? [{ id: "sessions", label: t.sessions }] : []),
      ];
    };

    /** Says why a branch was not changed. */
    const notMoved = (target: TargetConfig, moved: Moved) => {
      const b = words.location.branches;
      if (moved === "busy") return words.sync.busy;
      if (moved === "unusable") return words.sync.unusable(settingsPath(agentDir));
      if (moved === "failed" || moved === "not-saved" || moved === "missing" || moved === "taken" || moved === "saved") return words.notSaved(settingsPath(agentDir));
      return b.failed(words.sync.failed(target.label, moved));
    };

    const branchTab = (target: TargetConfig): { items: Option[]; actions: Option[]; cursor?: string } => {
      const b = words.location.branches;
      const now = String(target.options.branch ?? "main");
      const again: Option = { id: "branches-again", label: b.again.label, description: b.again.help, act: async () => { await reread(); } };
      const notes: Option[] = [{ id: "each", label: b.each }];
      const branches = lastRead?.branches;
      if (!branches || "error" in branches) {
        notes.push({ id: "unread", label: branches ? b.unread(words.sync.failed(target.label, branches.error)) : b.stopped });
        return { items: [...notes, { id: `branch:${now}`, label: now, value: b.value(true, false, false, undefined) }], actions: [again] };
      }
      const { read, known } = branches;
      const there = read.branches.some((one) => one.name === now);
      if (!there && known) notes.push({ id: "gone", label: b.gone(now, target.label) });
      if (read.others) notes.push({ id: "others", label: b.others(read.others) });
      const names = [...(there ? [] : [now]), ...read.branches.map((one) => one.name)];
      // The one the user selected, while it is there: worked out at each drawing, never written back, so that a drawing
      // from a list read before a change (the page waits while it is read again) does not undo the change.
      const selected = names.includes(picked) && !(!there && picked === now && known) ? picked : there ? now : read.default && names.includes(read.default) ? read.default : read.branches[0]?.name ?? now;
      const rows = names.map((name): Option => {
        const mine = name === now;
        const missing = mine && !there ? (known ? "gone" as const : "new" as const) : undefined;
        return {
          id: `branch:${name}`, label: name, value: b.value(mine, name === read.default, name === selected, missing),
          description: b.help(mine, name === selected, missing),
          act: () => { picked = name; },
        };
      });
      const chosenBranch = read.branches.find((one) => one.name === selected);
      /** Does `work` to the branches, waiting on the page; says how it went (`said`) and reads them again. */
      const branchWork = async <T extends string>(waiting: string, work: (signal: AbortSignal) => Promise<T>, said: (result: T) => void): Promise<Acted> => {
        let result: T | undefined;
        await readingStopped(() => onPage(waiting, target.label, async (signal) => {
          const done = await work(signal);
          if (signal.aborted) return;
          result = done;
          await readAgain(signal);
        }));
        if (result !== undefined) said(result);
      };
      /** Says how creating `typed` from `from` went. */
      const madeBranch = (made: Moved, typed: string, from: string) => {
        if (made === "saved") { notify(b.created(typed, from)); picked = typed; }
        else if (made === "taken") notify(b.taken(typed, target.label), true);
        else if (made === "missing") notify(b.missing(from, target.label), true);
        else if (made === "not-saved") notify(b.createdNotSaved(typed, now, settingsPath(agentDir)), true);
        else notify(notMoved(target, made), true);
      };
      /** Says how going to the new branch `typed`, which the next sync makes, went. */
      const startedBranch = (made: Exclude<Moved, "missing" | "not-saved">, typed: string) => {
        if (made === "saved") { notify(b.started(typed)); picked = typed; }
        else if (made === "taken") notify(b.taken(typed, target.label), true);
        else notify(notMoved(target, made), true);
      };
      /**
       * A new branch: a copy of the one selected, when it is on the repository; when it is not (the repository has no
       * branch to copy, or this computer's is not made yet), one that the next sync makes with this computer's files.
       */
      const from = chosenBranch?.name;
      const create = (typed: string): Promise<Acted> | Acted => {
        if (!isBranchName(typed)) { notify(words.addLocation.badBranch, true); return; }
        return from === undefined
          ? branchWork(b.creating, (signal) => startBranch(agentDir, id, typed, signal), (made) => startedBranch(made, typed))
          : branchWork(b.creating, (signal) => newBranch(agentDir, id, from, typed, signal), (made) => madeBranch(made, typed, from));
      };
      const actions: Option[] = [
        ...(chosenBranch && selected !== now ? [{
          id: "switch", label: b.switchTo.label(selected), description: b.switchTo.help,
          act: async (): Promise<Acted> => {
            const name = selected;
            return branchWork(b.switching, (signal) => switchBranch(agentDir, id, name, signal), (moved) => {
              if (moved === "saved") notify(words.location.branchChanged(name));
              else notify(moved === "missing" ? b.missing(name, target.label) : notMoved(target, moved), true);
            });
          },
        }] : []),
        {
          id: "new", label: b.create.label(from), description: b.create.help(from), opens: true,
          // Typed in its row; then created, and the branches read again, while the page waits.
          typed: {
            placeholder: b.create.placeholder,
            done: create,
          },
          // Pi's own dialogs have no row to type in: there it asks in Pi's text box.
          act: async (): Promise<Acted> => {
            const typed = (await ui.input(b.create.title(from), b.create.placeholder))?.trim();
            if (!typed) return;
            return create(typed);
          },
        },
        ...(chosenBranch && selected !== now && selected !== read.default ? [{
          id: "delete", label: b.remove.label(selected), description: b.remove.help, opens: true,
          act: async (): Promise<Acted> => {
            const name = selected;
            const commit = chosenBranch.commit;
            if (!(await ui.confirm(b.remove.title(name, target.label), b.remove.message(target.label)))) return;
            return branchWork(b.deleting, (signal) => removeBranch(agentDir, id, name, commit, signal), (done) => {
              if (done === "deleted" || done === "gone") { notify(b.deleted(name, target.label)); picked = now; }
              else if (done === "moved") notify(b.moved(name, target.label), true);
              else if (done === "current") notify(b.current(name), true);
              else if (done === "busy") notify(words.sync.busy, true);
              else if (done === "failed") notify(words.removed, true);
              else notify(b.failed(words.sync.failed(target.label, done)), true);
            });
          },
        }] : []),
      ];
      return { items: [...notes, ...rows], actions, cursor: `branch:${selected}` };
    };

    /** What is added here waits on the list; for each, whether the list has it already, or why it cannot take it. */
    const pendingStates = (target: TargetConfig) => {
      const list = lastRead?.list ?? {};
      return (target.pending ?? []).map((item) => {
        const same = list.manifest?.items.find((one) => one.id === item.id);
        const there = same !== undefined && sameItem(same, item);
        const why = !list.manifest || there ? undefined : same && same.path === item.path ? "different" as const : takenBy(list.manifest, [], [item]);
        return { item, there, why };
      });
    };

    const filesTab = (target: TargetConfig): { items: Option[]; actions: Option[] } => {
      const pending = target.pending ?? [];
      const list = lastRead?.list ?? {};
      const empty = Boolean(list.manifest && !list.manifest.unusable && !list.manifest.items.length && !pending.length);
      const notes: Option[] = [
        ...(list.error ? [{ id: "error", label: words.sync.failed(target.label, list.error) }] : []),
        ...(list.manifest?.unusable ? [{ id: "unusable", label: words.location.unusableList }] : []),
        ...(list.manifest?.problems ?? []).map((problem, at) => ({ id: `problem:${at}`, label: words.location.itemLeftOut(problem.id, problem.why) })),
        ...(empty ? [{ id: "none", label: words.location.noItems }] : []),
      ];
      const rows = (list.manifest?.items ?? []).map((item): Option => ({
        id: `item:${item.id}`, onOff: true, label: item.path, value: onOff(target.joined.includes(joinKey(item))), description: itemHelp(item),
        act: () => setJoined(id, [item], !target.joined.includes(joinKey(item))),
        remove: async () => {
          if (!(await ui.confirm(words.location.removeItem.title(item.path), words.location.removeItem.message(target.label)))) return;
          if (await removeFromList(id, target, item.id, listAgain)) setJoined(id, [item], false);
        },
      }));
      // Added here, for the next sync: why one would not go on the list is said on its row.
      // One already on the list as it was added (another computer put it there) is only turned on by the sync.
      const pendingRows = pendingStates(target).map(({ item, there, why }): Option => ({
        id: `pending:${item.id}`, label: item.path, value: there ? words.location.toTurnOn : words.location.toAdd,
        description: why ? words.location.held[why](target.label) : there ? words.location.thereHelp(target.label) : words.location.pendingHelp(target.label),
        remove: () => {
          const saved = updateConfig(agentDir, (config) => {
            const now = config.targets[id];
            if (!now?.pending) return config;
            const { pending: _was, ...rest } = now;
            const left = now.pending.filter((one) => one.id !== item.id);
            return { ...config, targets: { ...config.targets, [id]: { ...rest, ...(left.length ? { pending: left } : {}) } } };
          });
          notify(saved === "saved" ? words.location.pendingRemoved(item.path) : saveError(saved), saved !== "saved");
        },
      }));
      // Also when the list could not be read now (no network): what is added waits for a sync anyway.
      const actions: Option[] = list.manifest?.unusable ? [] : [
        { id: "template", label: words.location.addTemplate.label, description: words.location.addTemplate.help, opens: true, act: async (): Promise<Acted> => {
          await page.list(() => ({
            title: words.templates.title,
            items: TEMPLATES.map((template): Option => ({ id: template.id, label: words.templates.names[template.id]!, description: words.templates.help[template.id]!, opens: true, act: async (): Promise<Acted> => { await templatePage(id, list, template); } })),
          }));
        } },
        { id: "path", label: words.location.addPath.label, description: words.location.addPath.help, opens: true, act: async (): Promise<Acted> => { await addPaths(id, list); } },
      ];
      return { items: [...notes, ...rows, ...pendingRows], actions };
    };

    const sessionsTab = async (target: TargetConfig): Promise<{ items: Option[]; actions: Option[]; search?: true; waiting?: string; reading?: Promise<void> }> => {
      const s = words.location.sessions;
      const p = s.pick;
      // Read for where the location is now: another branch or repository has other sessions.
      const from = JSON.stringify(target.options);
      const start = async (before?: SessionsRead) => {
        forgetSessions();
        const stop = new AbortController();
        // Read behind the page, which shows that it reads and is drawn again with what was read; in Pi's own dialogs,
        // before the tab is shown, on the waiting screen.
        const done: Promise<void> = drawsAgain
          ? listing(target, stop.signal).then((got) => { reading.got = asRead(got); })
          : waitFor(p.loading, target.label, (signal) => listing(target, signal)).then((got) => { reading.got = got === undefined ? "stopped" : asRead(got); });
        const reading: NonNullable<typeof sessions> = sessions = { from, stop, done, ...(before ? { before } : {}) };
        knownChoice.set(id, asKnown(target.sessions));
        if (!drawsAgain) await done;
        return reading;
      };
      // Read again behind the list when another window changed the choice: it may have chosen sessions that were not there.
      const now = sessions?.from !== from ? await start() : knownChoice.get(id) === asKnown(target.sessions) ? sessions : await start(sessions.got ?? sessions.before);
      const got = now.got ?? now.before;
      const { done } = now;
      /** Drawn again with what is read now, behind what was read before. */
      const later = now.got ? {} : { reading: done };
      const choice = target.sessions;
      const all: Option = { id: "all", label: p.all.label, toggle: choice === true, description: p.all.help, act: () => { choose(id, () => withAll(choice !== true)); } };
      const again: Option = { id: "sessions-again", label: p.again.label, description: p.again.help, act: forgetSessions };
      const none: Option[] = choice && choice !== true ? [{ id: "none", label: p.none.label, description: p.none.help, act: () => { choose(id, () => withAll(false)); } }] : [];
      const notes: Option[] = [{ id: "secrets", label: s.secrets(target.label) }];
      if (got === undefined) return { items: notes, actions: [all], waiting: p.loading, reading: done };
      if (got === "stopped" || "failed" in got) {
        notes.push({ id: "unread", label: got === "stopped" ? p.stopped : words.sync.failed(target.label, got.failed) });
        return { items: notes, actions: [all, ...none, again], ...later };
      }
      const read = got;
      // A change to some projects needs the whole list: with the location unread, only all or none.
      const whole = !read.error;
      if (!whole) notes.push({ id: "unread", label: p.unread(target.label, read.error!) });
      if (!read.projects.length) notes.push({ id: "empty", label: whole ? p.empty(target.label) : s.noneHere });
      const listed: Listed = new Map(read.projects.map((project) => [project.folder, project.sessions.map((one) => one.path)]));
      // This project first, then the others as they came, the latest first.
      const projects = [...read.projects].sort((a, b) => Number(b.folder === current.folder) - Number(a.folder === current.folder));
      const rows = projects.map((project): Option => {
        const state = projectState(choice ?? withAll(false), project.folder, listed);
        const count = project.sessions.length;
        const value = state === "all" ? s.all : p.value(state, count);
        if (!whole) return { id: `project:${project.folder}`, label: p.read(projectName(project), value) };
        return {
          id: `project:${project.folder}`, label: projectName(project), value,
          toggle: state === "all" || (count > 0 && state === count) ? true : state === 0 ? false : "some",
          description: p.project(count, project.sessions.filter((one) => one.here).length, project.sessions.filter((one) => one.there).length, target.label, state !== "all" && state === count && count > 0),
          opens: true,
          act: () => projectPage(id, target.label, project, listed),
          turn: (on: boolean) => { choose(id, (now) => withProjects(now, [project.folder], on, listed)); },
        };
      });
      const selection = whole ? selectionOf(choice, projects) : [];
      const review: Option[] = selection.length ? [{
        id: "selection", label: s.selection.row(selection.reduce((count, one) => count + one.sessions.length, 0), selection.length), description: s.selection.rowHelp, opens: true,
        act: () => selectionPage(id, target.label, from, projects, listed),
      }] : [];
      return { items: [...notes, ...rows], actions: [all, ...review, ...(whole ? [] : [...none, again])], ...(whole ? { search: true as const } : {}), ...later };
    };

    await page.list(async (_seen, tab) => {
      const state = locationState(id);
      if (state.kind !== "ok") return { title: first.label, items: [{ id: state.kind, label: goneNote(state.kind) }] };
      const { target } = state;
      const where = target.type === "git" ? String(target.options.url ?? "") : typeof target.options.folder === "string" ? fromHome(target.options.folder, homedir()) : "";
      const adds = pendingStates(target).filter((one) => !one.there && !one.why).length;
      const repository = target.type === "git" && typeof target.options.url === "string" ? readRepository(target.options.url) : undefined;
      const signsIn = typeof repository === "object" && repository.kind !== "local";
      // The same under every tab. After a sync, what it shows is read again: another computer may have changed it.
      const common: Option[] = [
        {
          id: "sync", apart: true, label: adds ? words.syncNow.adds(adds) : words.syncNow.label, description: adds ? words.syncNow.helpAdds : words.syncNow.helpOne,
          act: (): Promise<Acted> => readingStopped(() => syncNow(id, readAgain)),
        },
        { id: "preview", label: words.preview.label, description: words.preview.help, opens: true, act: async (): Promise<Acted> => { if (await preview(id) !== "quit") await reread(); } },
        ...(signsIn ? [{ id: "sign-in", label: words.location.signInAgain.label, description: words.location.signInAgain.help, opens: true, act: async (): Promise<Acted> => {
          const folder = targetFolder(agentDir, id);
          // The sign-in and the URL go together: when the URL is not saved, the sign-in before comes back.
          const restore = keepSignIn(folder);
          const reached = await signInPage(repository as Repository, target.label, folder);
          if (reached && reached.url !== target.options.url) {
            const saved = await changeTarget(agentDir, id, { ...target.options, url: reached.url }, false);
            if (saved === "busy") notify(words.sync.busy, true);
            else if (saved !== "saved") notify(saveError(saved), true);
            if (saved !== "saved") restore();
          }
          if (reached) await reread();
        } }] : []),
        { id: "remove", label: words.location.remove.label, description: words.location.remove.help, opens: true, act: async (): Promise<Acted> => {
          if (!(await ui.confirm(words.location.remove.title(target.label), words.location.remove.message(target.label)))) return;
          const removed = await removeTarget(agentDir, id);
          if (removed === "busy") { notify(words.sync.busy, true); return; }
          if (removed !== "removed") { notify(words.location.remove.failed(target.label, dirname(settingsPath(agentDir))), true); return; }
          return "leave";
        } },
      ];
      const own = tab === "branch" ? branchTab(target) : tab === "sessions" ? await sessionsTab(target) : filesTab(target);
      return { title: words.location.title(target.label, where), ...own, actions: [...own.actions, ...common] };
    }, { tabs, ...(added ? { tab: "files" } : {}) });
    forgetSessions();
  };

  /** Why no way to a repository worked, as one sentence. */
  const whyNot = (why: NotReached, label: string, url: string, then: string = words.signIn.then.again): string => words.signIn.why[why]!(why === "host-key" ? firstConnect(url) : label, then);

  /** Checks `ways` to the repository with what the location has in `folder`, while the user can stop it with Esc. */
  /** The check of `ways`, with what the location was given (`own`) or as from a terminal. A folder for the check that cannot be made is said, not thrown. */
  const check = async (ways: readonly string[], folder: string, label: string, own = true) => {
    try {
      return await waitFor(words.addLocation.checking, label, (signal) => findWay(ways, folder, runGit, signal, own));
    } catch {
      notify(words.signIn.notSaved(folder), true);
      return undefined;
    }
  };
  const allWays = async (repository: Repository) => waysTo(repository, repository.host && repository.kind !== "local" ? await sshAliasesOf(repository.host) : []);

  /**
   * How this computer signs in to `repository`, when it cannot read and write it as it is (`why`), or again: with a
   * token or with a key for this repository only, kept in the location's folder, or through a name of the user's SSH
   * config, with the key that name has there. Resolves to the way that works.
   */
  const signInPage = async (repository: Repository, label: string, folder: string, why?: NotReached): Promise<Reached | undefined> => {
    const s = words.signIn;
    const https = repository.kind === "ssh" && !repository.github && repository.host && await isSshAlias(repository.host) ? undefined : httpsUrlOf(repository);
    const ssh = sshUrlOf(repository);
    const restore = keepSignIn(folder);
    let reason = why;
    let reached: Reached | undefined;
    /**
     * The end of a check: the way that works, or why it did not. A token that did not work goes at once (the next one
     * is pasted again); a key stays until the page is left, as the user can still add it to the repository.
     */
    const done = (found: Reached | { failed: NotReached } | undefined, refused: string, then: string, putBack = false, url = ssh ?? repository.url): Acted => {
      if (found && !("failed" in found)) { reached = found; notify(s.signedIn(label)); return "leave"; }
      if (putBack) restore();
      if (found) notify(found.failed === "host-key" || found.failed === "network" ? whyNot(found.failed, label, url, then) : refused, true);
    };

    const tokenSteps = async (url: string): Promise<Acted> => {
      const page_ = tokenPage(repository);
      const open = async () => { if (page_ && !(await openInBrowser(page_))) notify(s.notOpened(page_), true); };
      await open();
      const named = (repository.path ?? "").replace(/\.git$/, "");
      await page.list(() => ({
        title: s.tokenPageTitle,
        items: (page_ ? s.tokenSteps(named) : s.tokenStepsOther(repository.host ?? label)).map((line, at) => ({ id: `step:${at}`, label: line })),
        actions: [
          {
            id: "paste", label: s.paste.label, description: s.paste.help,
            act: async (): Promise<Acted> => {
              let username = "x-access-token";
              if (!repository.github) {
                const typed = (await ui.input(s.userTitle(repository.host ?? label), s.userPlaceholder))?.trim();
                if (!typed) return;
                if (!oneLine(typed)) { notify(s.userNotOneLine, true); return; }
                username = typed;
              }
              const token = (await ui.input(s.tokenTitle, s.tokenPlaceholder, { secret: true }))?.trim();
              if (!token) return;
              if (!oneLine(token)) { notify(s.notOneLine, true); return; }
              try { saveToken(folder, url, username, token); } catch { notify(s.notSaved(folder), true); return; }
              return done(await check([url], folder, label), s.notAccepted(label, Boolean(repository.github)), s.then.token, true);
            },
          },
          ...(page_ ? [{ id: "open", label: s.openAgain.label, description: s.openAgain.help, act: open }] : []),
        ],
      }));
      return reached ? "leave" : undefined;
    };

    const keySteps = async (url: string): Promise<Acted> => {
      let tried = false;
      let kept = true;
      const key = await waitFor(s.making, label, async (signal) => {
        try {
          const made = await newKey(folder, url, label, signal);
          tried = !signal.aborted;
          return made;
        } catch { kept = false; return undefined; }
      });
      // No new key (stopped, or no ssh-keygen): the location keeps what it had.
      if (key === undefined) { restore(); if (!kept) notify(s.notSaved(folder), true); else if (tried) notify(s.noKeygen, true); return; }
      const copy = () => copyToClipboard(key).then((made) => made.where, () => "nowhere" as const);
      let copied = await copy();
      const page_ = keyPage(repository);
      if (page_ && !(await openInBrowser(page_))) notify(s.notOpened(page_), true);
      await page.list(() => ({
        title: s.keyTitle(label),
        items: [
          { id: "copied", label: s.keyCopied[copied] },
          { id: "key", label: key },
          { id: "steps", label: page_ ? s.keyStepsGitHub : s.keyStepsOther(repository.host ?? label) },
          { id: "kept", label: s.keyKept },
        ],
        actions: [
          { id: "check", label: s.check.label, description: s.check.help, act: async () => done(await check([url], folder, label), s.keyNotAccepted(label), s.then.key) },
          { id: "copy", label: s.copyAgain.label, description: s.copyAgain.help, act: async () => { copied = await copy(); } },
        ],
      }));
      if (!reached) restore();
      return reached ? "leave" : undefined;
    };

    const names = repository.host && repository.path ? sshNames(repository.host) : [];
    const nameSteps = async (): Promise<Acted> => {
      await page.list(() => ({
        title: s.namesTitle,
        items: names.map((name): Option => ({
          id: `name:${name}`, label: name,
          act: async (): Promise<Acted> => {
            const ways = waysThrough(repository, name);
            const found = await check(ways, folder, label, false);
            // The location has one sign-in: what it was given before goes.
            if (found && !("failed" in found)) forgetSignIn(folder);
            return done(found, s.nameNotAccepted(label, name, names.length > 1), s.then.name, false, ways[0]);
          },
        })),
      }));
      return reached ? "leave" : undefined;
    };

    await page.list(() => ({
      title: s.title(label),
      items: reason ? [{ id: "why", label: whyNot(reason, label, ssh ?? repository.url) }] : [],
      actions: [
        ...(https ? [{ id: "token", label: s.token.label, description: repository.github ? s.token.helpGitHub : s.token.help, opens: true, act: () => tokenSteps(https) }] : []),
        ...(ssh ? [{ id: "key", label: s.key.label, description: s.key.help, opens: true, act: () => keySteps(ssh) }] : []),
        ...(names.length ? [{ id: "name", label: s.name.label, description: s.name.help, opens: true, act: nameSteps }] : []),
        {
          id: "again", label: s.again.label, description: s.again.help,
          act: async (): Promise<Acted> => {
            // As this computer signs in from a terminal: what the location was given is what is being replaced.
            const ways = await allWays(repository);
            const found = await check(ways, folder, label, false);
            if (found && "failed" in found) reason = found.failed;
            if (found && !("failed" in found)) forgetSignIn(folder);
            return done(found, whyNot(reason ?? "no-access", label, ssh ?? repository.url), s.then.again);
          },
        },
      ],
    }));
    return reached;
  };

  /** Saves `target` as the location `id`; says why when it was not saved. */
  const save = (id: string, target: TargetConfig): boolean => {
    const saved = updateConfig(agentDir, (config) => ({ ...config, targets: { ...config.targets, [id]: target } }));
    if (saved === "saved") return true;
    notify(saveError(saved), true);
    return false;
  };

  const askName = async (set: (name: string) => void): Promise<void> => {
    const typed = (await ui.input(words.addLocation.nameTitle, words.addLocation.namePlaceholder))?.trim();
    if (typed) set(typed);
  };

  /** What the repository step was given. Kept while the user goes back to the first step and returns. */
  interface GitAnswers { repository?: Repository; name?: string; branch?: string }
  /** What a folder step was given. */
  interface FolderAnswers {
    folder?: string;
    /** The network share the folder is on, as the mount table says. */
    mount?: Mount;
    /** The drive the folder is on, when it is not on a share. */
    volume?: string;
    name?: string;
  }

  /** What the sign-in page of a server was given; the password stays in memory only. */
  interface ServerAnswers { user?: string; password?: string }

  /** The repository step: its address, name and branch, then the check. Resolves to the location's id once it is saved. */
  const gitStep = async (given: GitAnswers): Promise<string | undefined> => {
    const a = words.addLocation;
    let saved: string | undefined;
    /** `false` when the box was left with Esc. */
    const askRepository = async (): Promise<boolean> => {
      const typed = await ui.input(a.repositoryTitle, a.repositoryPlaceholder);
      if (typed === undefined) return false;
      if (!typed.trim()) return true;
      const read = readRepository(typed);
      if (read === "sign-in") notify(a.signInInUrl, true);
      else if (!read) notify(a.notRepository, true);
      else { given.repository = read; if (read.branch) given.branch = read.branch; }
      return true;
    };
    if (!given.repository && !(await askRepository())) return undefined;
    await page.list(() => ({
      title: a.gitTitle,
      items: [
        { id: "repository", label: a.repositoryRow, value: given.repository?.url ?? a.notSet, act: async () => { await askRepository(); } },
        { id: "name", label: a.nameRow, value: given.name ?? (given.repository?.name || a.notSet), act: () => askName((typed) => { given.name = typed; }) },
        {
          id: "branch", label: a.branchRow, value: given.branch ?? a.defaultBranch,
          act: async () => {
            const typed = await ui.input(a.branchTitle, a.branchPlaceholder);
            if (typed === undefined) return;
            if (typed.trim() && !isBranchName(typed.trim())) { notify(a.badBranch, true); return; }
            given.branch = typed.trim() || undefined;
          },
        },
      ],
      actions: [{
        id: "add", label: a.add.label, description: a.add.help,
        act: async (): Promise<Acted> => {
          const repository = given.repository;
          if (!repository) { notify(a.noRepository, true); return; }
          const label = given.name ?? (repository.name || repository.url);
          const id = newTargetId(label, loadConfig(agentDir).config.targets);
          const folder = targetFolder(agentDir, id);
          // Only what this check makes is removed when the location is not added: a folder that is there already is
          // another window's.
          const made = !existsSync(folder);
          try {
            let found = await check(await allWays(repository), folder, label);
            if (found === undefined) return;
            if ("failed" in found) {
              if (repository.kind === "local") { notify(whyNot(found.failed, label, repository.url), true); return; }
              found = await signInPage(repository, label, folder, found.failed);
              if (!found) return;
            }
            if (!save(id, { type: "git", label, options: { url: found.url, branch: given.branch ?? found.branch ?? "main" }, joined: [] })) return;
            saved = id;
            return "leave";
          } finally {
            if (!saved && made && !(id in loadConfig(agentDir).config.targets)) rmSync(folder, { recursive: true, force: true });
          }
        },
      }],
    }));
    return saved;
  };

  /** The folder step, on this computer or on the network share `share`. Resolves to the location's id once it is saved. */
  const folderStep = async (given: FolderAnswers, share?: Mount): Promise<string | undefined> => {
    const a = words.addLocation;
    let saved: string | undefined;
    /** `false` when the picker was left with ← or Esc. */
    const choose = async (): Promise<boolean> => {
      const picked = await pickPath(screen.context, share
        ? { title: a.shareTitle(share.point), pick: "folder", start: share.point, root: share.point, placeholder: a.folderPlaceholder }
        : { title: a.pickTitle, pick: "folder", start: homedir(), shortcuts: cloudFolders(), placeholder: a.folderPlaceholder });
      if (!picked) return false;
      // A typed path on a drive or share that is not connected would be written to this computer's own disk.
      const volume = volumeOf(picked, process.platform);
      if (volume && (await unconnected(volume))) { notify(a.notConnected(volume), true); return true; }
      given.folder = picked;
      // The share the folder is on, also when a path outside the share chosen first was typed; the share chosen counts
      // even when the mount table cannot be read again. A drive connected by name is checked too: when it goes, its
      // folder would be written on this computer's own disk.
      given.mount = mountOf(picked, [...(share ? [share] : []), ...(await networkMounts())]);
      given.volume = volume;
      return true;
    };
    if (!given.folder && (!(await choose()) || !given.folder)) return undefined;
    await page.list(() => {
      const { folder, mount, name } = given;
      return {
        title: share ? a.networkTitle : a.folderTitle,
        items: [
          ...(mount && !share ? [{ id: "share", label: a.onShare(mount.source) }] : []),
          { id: "folder", label: a.folderRow, value: folder ? fromHome(folder, homedir()) : a.notSet, act: async () => { await choose(); } },
          { id: "name", label: a.nameRow, value: name ?? (folder ? basename(folder) || folder : a.notSet), act: () => askName((typed) => { given.name = typed; }) },
        ],
        actions: [{
          id: "add", label: a.add.label, description: a.add.help,
          act: async (): Promise<Acted> => {
            if (!folder) { notify(a.noFolder, true); return; }
            const label = name ?? (basename(folder) || folder);
            const id = newTargetId(label, loadConfig(agentDir).config.targets);
            const target: TargetConfig = { type: "fs", label, options: folderOptions(folder, given.mount, given.volume), joined: [] };
            const reached = await waitFor(a.checking, label, (signal) => withBackend(id, target, (backend) => backend.testConnection(signal)));
            if (!reached) return;
            if (typeof reached === "string") { notify(a.notAdded(label, reached), true); return; }
            if (!reached.ok) { notify(reached.code === "AUTH_FAILED" ? a.notWritable(label) : a.notAdded(label, reached.code), true); return; }
            if (!save(id, target)) return;
            saved = id;
            return "leave";
          },
        }],
      };
    });
    return saved;
  };

  /** The folder step on `share`, with what was given for it before. */
  const shareStep = (kept: Map<string, FolderAnswers>, share: Mount): Promise<string | undefined> => {
    const given = kept.get(share.point) ?? {};
    kept.set(share.point, given);
    return folderStep(given, share);
  };

  /**
   * A server on this network: its shared folders, and one connected as the Finder connects it. A computer that is
   * signed in to the server already needs no password; otherwise the sign-in page asks for a user name and password,
   * which are kept while the user goes back and returns, and not saved.
   */
  const serverStep = async (server: Server, given: ServerAnswers, kept: Map<string, FolderAnswers>): Promise<string | undefined> => {
    const a = words.addLocation;
    let saved: string | undefined;
    // The user name of a share of this server that is connected already, which the Finder may be signed in with.
    const connectedAs = userOn(server.host, await networkMounts());
    // A computer may have no name for this user (no line in /etc/passwd): the page then asks for one.
    const own = (() => { try { return userInfo().username; } catch { return ""; } })();
    const user = () => given.user ?? connectedAs ?? own;
    /** The shared folders; `"sign-in"` when connecting one asks for a password that was not given. */
    const sharesPage = async (shares: readonly string[]): Promise<"sign-in" | undefined> => {
      let signIn = false;
      await page.list(() => ({
        title: a.sharesTitle(server.name),
        items: shares.map((share): Option => ({
          id: `share:${share}`, label: share, description: a.shareOnServerHelp, opens: true,
          act: async (): Promise<Acted> => {
            const mount = await waitFor(a.connecting, `${server.name}/${share}`, (signal) => connectShare(server.host, share, user(), given.password, signal));
            if (!mount) return;
            if ("failed" in mount) {
              if (mount.failed === "sign-in" && given.password === undefined) { signIn = true; return "leave"; }
              notify(a.notOpened[mount.failed]!(server.name), true);
              return;
            }
            saved = await shareStep(kept, mount);
            return saved ? "leave" : undefined;
          },
        })),
      }));
      return signIn && !saved ? "sign-in" : undefined;
    };
    /** Reads the shared folders and shows them; says why when they could not be read. */
    const open = async (): Promise<Acted> => {
      const found = await waitFor(a.reading, server.name, (signal) => listShares(server.host, user(), given.password, signal));
      if (!found) return;
      if ("failed" in found) { notify(a.notOpened[found.failed]!(server.name), true); return; }
      if (!found.shares.length) { notify(a.noSharesOn(server.name), true); return; }
      // With no password given, a share that asks for one is said to be refused here, on the sign-in page.
      if ((await sharesPage(found.shares)) === "sign-in") notify(a.notOpened["sign-in"]!(server.name), true);
      return saved ? "leave" : undefined;
    };
    if (given.password === undefined) {
      const found = await waitFor(a.reading, server.name, (signal) => listShares(server.host, user(), undefined, signal));
      if (!found) return undefined;
      if ("failed" in found && found.failed !== "sign-in") { notify(a.notOpened[found.failed]!(server.name), true); return undefined; }
      // No shared folder for this user without a password: another user name may have some.
      if (!("failed" in found) && found.shares.length && (await sharesPage(found.shares)) !== "sign-in") return saved;
    }
    await page.list(() => ({
      title: a.signInTitle(server.name),
      items: [
        {
          id: "user", label: a.userRow, value: user(),
          act: async () => {
            const typed = (await ui.input(a.userTitle(server.name), a.userPlaceholder))?.trim();
            if (typed) given.user = typed;
          },
        },
        {
          id: "password", label: a.passwordRow, value: given.password ? a.passwordSet : a.notSet,
          act: async () => {
            const typed = await ui.input(a.passwordTitle(server.name), a.passwordPlaceholder, { secret: true });
            if (typed !== undefined) given.password = typed || undefined;
          },
        },
      ],
      actions: [{
        id: "connect", label: a.connect.label, description: a.connect.help,
        act: async (): Promise<Acted> => (user() ? open() : (notify(a.noUser, true), undefined)),
      }],
    }));
    return saved;
  };

  /**
   * The network shares connected now, read again each time the page is drawn, and the servers on this network, looked
   * for once: a share is chosen, or a server and then one of its shares, then a folder on it.
   */
  const networkStep = async (kept: Map<string, FolderAnswers>, signIns: Map<string, ServerAnswers>): Promise<string | undefined> => {
    const a = words.addLocation;
    let saved: string | undefined;
    const servers = await waitFor(a.looking, "", (signal) => find(signal));
    if (servers === undefined) return undefined;
    await page.list(async () => {
      const shares = await networkMounts();
      const connected = shares.map((share, at): Option => ({
        id: `share:${at}`, label: share.point, value: share.source, description: a.shareHelp, opens: true,
        ...(at === 0 ? { group: a.connectedGroup } : {}),
        act: async () => { saved = await shareStep(kept, share); return saved ? "leave" : undefined; },
      }));
      // Where its shared folders cannot be listed here, a server says how to reach it.
      const found = servers.map((server, at): Option => !server.canConnect ? {
        id: `server:${server.name}`, label: server.name, ...(server.address ? { value: server.address } : {}), description: a.serverElsewhereHelp,
        ...(at === 0 ? { group: a.serversGroup } : {}),
        act: () => { notify(a.serverElsewhere(server.address ?? server.name)); },
      } : {
        id: `server:${server.name}`, label: server.name, description: a.serverHelp, opens: true,
        ...(at === 0 ? { group: a.serversGroup } : {}),
        act: async () => {
          const given = signIns.get(server.host) ?? {};
          signIns.set(server.host, given);
          saved = await serverStep(server, given, kept);
          return saved ? "leave" : undefined;
        },
      });
      return {
        title: a.networkTitle,
        items: connected.length || found.length ? [...connected, ...found] : [{ id: "none", label: a.noShares }],
      };
    });
    return saved;
  };

  /** Asks where Pi's settings are kept, then the steps of that kind, and opens the new location's page. */
  const addLocation = async (): Promise<boolean> => {
    const a = words.addLocation;
    let added: string | undefined;
    const step = (run: () => Promise<string | undefined>) => async (): Promise<Acted> => { added = await run(); return added ? "leave" : undefined; };
    // Each kind keeps what was given for it while the user goes back here and returns.
    const git: GitAnswers = {};
    const folder: FolderAnswers = {};
    const shares = new Map<string, FolderAnswers>();
    const signIns = new Map<string, ServerAnswers>();
    await page.list(() => ({
      title: a.whereTitle,
      items: [
        { id: "git", label: a.git.label, description: a.git.help, opens: true, act: step(() => gitStep(git)) },
        { id: "folder", label: a.folder.label, description: a.folder.help, opens: true, act: step(() => folderStep(folder)) },
        { id: "network", label: a.network.label, description: a.network.help, opens: true, act: step(() => networkStep(shares, signIns)) },
      ],
    }));
    if (!added) return false;
    await locationPage(added, true);
    return true;
  };

  try {
    // A computer with no location yet starts by adding one; the main page follows once one is added.
    const start = loadConfig(agentDir);
    if (!start.unusable && !Object.keys(start.config.targets).length && !(await addLocation())) return last;
    await page.list(() => {
      const { config, unusable } = loadConfig(agentDir);
      const locations = Object.entries(config.targets);
      return {
        title: words.title,
        items: [
          ...(unusable ? [{ id: "unusable", label: words.sync.unusable(settingsPath(agentDir)) }] : []),
          { id: "at-start", onOff: true, label: words.atStart.label, value: onOff(config.atStart), description: words.atStart.help, act: () => saving((latest) => ({ ...latest, atStart: !latest.atStart })) },
          ...(locations.length ? locations.map(([id, target], place): Option => ({
            id: `location:${id}`, label: target.label, value: words.typeName(target.type), description: words.locationHelp(target.type), opens: true,
            ...(place === 0 ? { group: words.locationsGroup } : {}),
            act: async () => { await locationPage(id); },
          })) : [{ id: "none", label: words.noLocations, group: words.locationsGroup }]),
        ],
        actions: [
          // With no location, a sync or a preview has nothing to do: only adding one is offered.
          ...(locations.length ? [
            { id: "sync", label: words.syncNow.label, description: words.syncNow.help, act: () => syncNow() },
            { id: "preview", label: words.preview.label, description: words.preview.help, opens: true, act: async () => { await preview(); } },
          ] : []),
          { id: "add", label: words.addLocation.label, description: words.addLocation.help, opens: true, act: async () => { await addLocation(); } },
        ],
      };
    }, { main: true });
    return last;
  } finally { screen.end(); }
}
