/**
 * The pages of /sync, drawn in one view by the shared dialogs: the main page (whether Pi syncs when it starts, the sync
 * locations), a location's page (its items, on or off for this computer), the templates, and the questions a sync asks.
 * Adding a location is a few steps, each a page that keeps what was given on it: `b` goes back one step, and Esc to
 * the first page, as anywhere. A computer
 * with no location yet starts there when it opens /sync.
 * Each page reads the settings file again when it draws; a location's list of items is read from the location when its
 * page opens and after each change, because reading it can take a moment.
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
import { projectState, withAll, withProjects, withSession, type Listed } from "./choice.ts";
import { words } from "./copy.ts";
import { asSyncError, type Backend, type SyncErrorCode } from "./driver.ts";
import { isBranchName } from "./drivers/git.ts";
import { findWay, firstConnect, forgetSignIn, httpsUrlOf, isSshAlias, keepSignIn, keyPage, newKey, oneLine, readRepository, runGit, saveToken, sshAliasesOf, sshNames, sshUrlOf, tokenPage, waysThrough, waysTo, type NotReached, type Reached, type Repository } from "./drivers/git-setup.ts";
import { realOf, refusedAt } from "./local.ts";
import { addItem, type Item, type Manifest } from "./manifest.ts";
import { anyCase, below, cleanPath, homePath, inHome, isOwn, joinKey, localPath, overlap, reservedKey, settingsPath } from "./paths.ts";
import { mountOf, networkMounts, unconnected, volumeOf, type Mount } from "./mounts.ts";
import { backendFor, targetFolder } from "./registry.ts";
import { connectShare, findServers, listShares, userOn, type Server } from "./servers.ts";
import { report } from "./report.ts";
import { removeFromManifest, fetchManifest, sameItem, type Answer } from "./run.ts";
import { changeTarget, removeTarget, type Outcome, type Run } from "./service.ts";
import { listSessions, sessionsHere, sessionsOffered, type ListedProject } from "./session-run.ts";
import { launcherPath, refreshLauncher } from "./launcher.ts";
import { piFunction, removeShell, setUpShell, settingsFileOf, shellOf } from "./shell.ts";
import { runsAsCode, TEMPLATES, type Template } from "./templates.ts";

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

  /** One question with its answers; Esc and "Decide later" leave it open. */
  const question = async (title: string, local: string, remote: string): Promise<Answer | undefined> => {
    const answer = await page.ask(() => ({ title, actions: [{ id: "local", label: local }, { id: "remote", label: remote }, { id: "later", label: words.questions.later }] }));
    return answer === "local" || answer === "remote" ? answer : undefined;
  };

  /** The questions of a sync, asked one after another: the answers by location and key. */
  const askAll = async (outcomes: readonly Outcome[]): Promise<Map<string, Map<string, Answer>>> => {
    const answers = new Map<string, Map<string, Answer>>();
    const q = words.questions;
    for (const { id, label, result } of outcomes) {
      if (!result?.waiting.length) continue;
      const mine = new Map<string, Answer>();
      const goneThere = result.waiting.filter((one) => one.held && one.do === "delete-local");
      const goneHere = result.waiting.filter((one) => one.held && one.do === "delete-remote");
      if (goneThere.length) {
        const answer = await question(q.goneThere(goneThere.length, label), q.putAllBack(label, goneThere.length), q.removeAllHere(goneThere.length));
        if (answer) for (const one of goneThere) mine.set(one.key, answer);
      }
      if (goneHere.length) {
        const answer = await question(q.goneHere(goneHere.length, label), q.removeAllThere(label, goneHere.length), q.restoreAllHere(goneHere.length));
        if (answer) for (const one of goneHere) mine.set(one.key, answer);
      }
      for (const one of result.waiting) {
        if (one.held) continue;
        const path = one.path ?? one.key;
        const answer = one.fields ? await question(q.fields(path, label, one.fields), q.keepHereValues(one.fields.length), q.useThereValues(label, one.fields.length))
          : one.why === "deleted-here" ? await question(q.deletedHere(path, label), q.removeThere(label), q.restoreHere)
            : one.why === "deleted-there" ? await question(q.deletedThere(path, label), q.putBack(label), q.removeHere)
              : await question(q.changedBoth(path, label), q.keepHere, q.useThere(label));
        if (answer) mine.set(one.key, answer);
      }
      if (mine.size) answers.set(id, mine);
    }
    return answers;
  };

  /** Syncs, asks what waits, and syncs again with the answers. */
  const syncNow = async (only?: string): Promise<Acted> => {
    let answers: Map<string, Map<string, Answer>> | undefined;
    // The round before the questions: what it did (files changed here, items put on a list) is done, and the round
    // after them would not say so; when that round does not end, or fails, it is all there is.
    let first: readonly Outcome[] | undefined;
    for (;;) {
      const outcomes = await waitFor(words.sync.working, "", (signal) => syncs.run({ now: now(), message: words.commitMessage, signal, ...(only ? { only } : {}), ...(answers ? { answers } : {}) }));
      if (outcomes === undefined || outcomes === "busy" || outcomes === "unusable") last = first ?? last;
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
  const readList = (id: string, target: TargetConfig) => waitFor(words.location.loading, target.label, async (signal): Promise<{ manifest?: Manifest; error?: SyncErrorCode | "type" | "options" }> => {
    const read = await withBackend(id, target, (backend) => fetchManifest(backend, signal).then(({ manifest }) => ({ manifest }), (error: unknown) => ({ error: asSyncError(error).code })));
    return typeof read === "string" ? { error: read } : read;
  });

  /** Removes the item `itemId` from a location's list; says what went wrong. */
  const removeFromList = async (id: string, target: TargetConfig, itemId: string): Promise<boolean> => {
    const result = await waitFor(words.location.removing, target.label, (signal) => withBackend(id, target, (backend) => removeFromManifest(backend, itemId, signal).catch((error: unknown) => asSyncError(error).code)));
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

  const itemHelp = (item: Pick<Item, "kind" | "include" | "json">) => (item.json ? words.location.jsonHelp : words.location.itemHelp(item.kind, item.include));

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
   * was, so that the next is near; `b` or Esc there ends it. Nothing is written to the location until the next sync.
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
    if (refused) return say({ own: words.location.addPath.own, sessions: words.location.addPath.sessions, settings: words.location.addPath.settings, "pi-folder": words.location.addPath.intoPi }[refused]);
    let kind: Item["kind"];
    try { kind = statSync(localPath(agentDir, path)).isDirectory() ? "folder" : "file"; } catch { return say(words.location.addPath.missing(path)); }
    // Also the ids of entries the list leaves out: one of them would hold the new item back.
    const taken = new Set([...(list.manifest?.entries ?? []).map((entry) => (typeof entry === "object" && entry !== null && "id" in entry ? String(entry.id) : "")), ...(target.pending ?? []).map((item) => item.id)]);
    const base = basename(path).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "item";
    let itemId = base;
    for (let count = 2; taken.has(itemId); count++) itemId = `${base}-${count}`;
    if (!addPending(id, list, [{ id: itemId, path, kind }])) return false;
    notify(words.location.added([path]));
    return true;
  };

  /** A page of the lines for the user's shell settings, under `why`, with a way to copy them. */
  const linesPage = async (why: string): Promise<void> => {
    const s = words.location.sessions;
    const lines = piFunction(launcherPath(agentDir));
    let copied: boolean | undefined;
    await page.list(() => ({
      title: s.manualTitle,
      items: [why, ...lines.split("\n")].map((label, at) => ({ id: `line:${at}`, label })),
      actions: [{ id: "copy", label: s.copy.label, description: s.copy.help, act: async () => { copied = await copyToClipboard(lines).then(() => true, () => false); } }],
      ...(copied === undefined ? {} : { status: [copied ? s.copied : s.notCopied] }),
    }));
  };

  /**
   * Turns sessions on with the location `id`, and puts the shell's pi into the user's shell settings: where it cannot,
   * the lines are shown for the user to add.
   */
  const sessionsOn = async (id: string, label: string): Promise<boolean> => {
    const s = words.location.sessions;
    const saved = updateConfig(agentDir, (config) => {
      const target = config.targets[id];
      return target ? { ...config, targets: { ...config.targets, [id]: { ...target, sessions: true as const } } } : config;
    });
    if (saved !== "saved") { notify(saveError(saved, s.notSaved(settingsPath(agentDir))), true); return false; }
    await refreshLauncher(agentDir);
    // Not stopped by Esc: what it writes, it checks and takes away itself.
    const setting = setUpShell(launcherPath(agentDir), process.env);
    await waitFor(s.settingUp, label, () => setting);
    const done = await setting;
    if (done.done === "set" || done.done === "already") { notify(s.on(label)); return true; }
    notify(s.onWithout(label));
    const shell = shellOf(process.env);
    const file = shell.kind === "other" ? "" : settingsFileOf(shell, process.env);
    await linesPage(done.done === "taken" ? s.taken(file) : done.done === "not-found" ? s.notFound(file) : done.done === "unwritable" ? s.unwritable(done.file) : s.otherShell(shell.kind === "other" ? shell.name : shell.kind));
    return true;
  };

  /** Turns sessions off with the location `id`; with no location left that syncs them, the shell's pi goes. */
  const sessionsOff = async (id: string, label: string): Promise<void> => {
    const saved = updateConfig(agentDir, (config) => {
      const target = config.targets[id];
      if (!target) return config;
      const { sessions: _was, ...rest } = target;
      return { ...config, targets: { ...config.targets, [id]: rest } };
    });
    if (saved !== "saved") { notify(saveError(saved), true); return; }
    const still = Object.values(loadConfig(agentDir).config.targets).some((target) => target.sessions);
    notify(words.location.sessions.off(label, still ? [] : await removeShell(process.env).catch(() => [])));
  };

  /** The page that asks whether Pi's sessions sync with the location `id`: what goes where, and what the shell gets. */
  const sessionsPage = async (id: string, label: string): Promise<void> => {
    const s = words.location.sessions;
    const here = await sessionsHere(agentDir);
    const shell = shellOf(process.env);
    const file = shell.kind === "other" ? undefined : settingsFileOf(shell, process.env);
    const said = [
      here.count ? s.here(here.count, here.bytes) : s.noneHere,
      ...(here.largest && here.count > 1 ? [s.largest(here.largest.bytes, here.largest.cwd)] : []),
      s.where(label),
      s.secrets(label),
      file ? s.shell(label, file) : s.otherShell(shell.kind === "other" ? shell.name : ""),
      ...piFunction(launcherPath(agentDir)).split("\n"),
    ];
    await page.list(() => ({
      title: s.title(label),
      items: said.map((line, at) => ({ id: `line:${at}`, label: line })),
      actions: [{ id: "turn-on", label: s.turnOn.label, description: s.turnOn.help(file), act: async (): Promise<Acted> => { if (await sessionsOn(id, label)) await pickPage(id); return "leave"; } }],
    }));
  };

  /** Saves a change to which sessions sync with the location `id`, while they sync; whether it was saved. */
  const choose = (id: string, change: (choice: SessionChoice) => SessionChoice): boolean => {
    const saved = updateConfig(agentDir, (config) => {
      const target = config.targets[id];
      return target?.sessions ? { ...config, targets: { ...config.targets, [id]: { ...target, sessions: change(target.sessions) } } } : config;
    });
    if (saved !== "saved") notify(saveError(saved), true);
    return saved === "saved";
  };
  /** Whether the location `id` still exists, or whether the settings file cannot be read or the location was removed. */
  const locationState = (id: string): { kind: "unusable" } | { kind: "removed" } | { kind: "ok"; target: TargetConfig } => {
    const { config, unusable } = loadConfig(agentDir);
    if (unusable) return { kind: "unusable" };
    const target = config.targets[id];
    return target ? { kind: "ok", target } : { kind: "removed" };
  };
  /** Whether sessions still sync with the location `id`, or whether the settings file is unreadable, the location was removed, or session sync was turned off elsewhere. */
  const sessionState = (id: string): { kind: "unusable" } | { kind: "removed" } | { kind: "stopped" } | { kind: "on"; choice: SessionChoice } => {
    const state = locationState(id);
    if (state.kind !== "ok") return state;
    return state.target.sessions ? { kind: "on", choice: state.target.sessions } : { kind: "stopped" };
  };
  const projectName = (project: ListedProject) => {
    const cwd = project.cwd?.trim();
    return `${words.location.sessions.pick.shown(cwd ? fromHome(cwd, homedir()) : project.folder)}${project.folder === current.folder ? words.location.sessions.pick.thisProject : ""}`;
  };

  /**
   * The list that chooses which sessions sync with the location `id`: all of them, then each project, read from this
   * computer and the location when it opens. A project opens its own sessions; several can be chosen at once. A change
   * to some projects or sessions needs the whole list: when the location could not be read, only all or none can be
   * chosen.
   */
  const pickPage = async (id: string): Promise<void> => {
    const p = words.location.sessions.pick;
    const first = loadConfig(agentDir).config.targets[id];
    if (!first?.sessions) return;
    const read = await waitFor(p.loading, first.label, (signal) => withBackend(id, first, (backend) => listSessions(agentDir, backend, signal).catch((error: unknown) => asSyncError(error).code)));
    if (read === undefined) return;
    if (typeof read === "string") { notify(words.sync.failed(first.label, read), true); return; }
    const listed: Listed = new Map(read.projects.map((project) => [project.folder, project.sessions.map((one) => one.path)]));
    const projectsOf = (rows: readonly Option[]) => rows.flatMap((row) => (row.id.startsWith("project:") ? [row.id.slice("project:".length)] : []));
    await page.list(() => {
      const currentState = sessionState(id);
      if (currentState.kind !== "on") {
        const label = currentState.kind === "unusable" ? words.sync.unusable(settingsPath(agentDir)) : currentState.kind === "removed" ? words.removed : p.stoppedElsewhere;
        return { title: p.title(first.label), items: [{ id: currentState.kind, label }] };
      }
      const { choice } = currentState;
      // Said above the keys: a row in this list can be ticked.
      const whole = !read.error;
      const notes = whole
        ? (read.projects.length ? [] : [p.empty(first.label)])
        : [p.unread(first.label, read.error!), ...(read.projects.length ? [] : [words.location.sessions.noneHere])];
      const rows = read.projects.map((project): Option => {
        const state = projectState(choice, project.folder, listed);
        const value = state === "all" ? words.location.sessions.all : p.value(state, project.sessions.length);
        return {
          // A row that cannot be chosen is text: its value is said in it.
          id: `project:${project.folder}`, label: whole ? projectName(project) : p.read(projectName(project), value), value,
          ...(whole ? {
            description: p.project(project.sessions.length, project.sessions.filter((one) => one.here).length, project.sessions.filter((one) => one.there).length, first.label),
            opens: true,
            act: () => projectPage(id, first.label, project, listed),
          } : {}),
        };
      });
      const batch = (on: boolean) => ({
        id: on ? "sync-all" : "sync-none",
        label: (picked: readonly Option[]) => (on ? p.syncAll : p.syncNone)(projectsOf(picked).length),
        act: async (picked: readonly Option[]) => (choose(id, (now) => withProjects(now, projectsOf(picked), on, listed)) ? picked.map((row) => row.id) : []),
      });
      return {
        title: p.title(first.label),
        ...(notes.length ? { status: notes } : {}),
        items: [
          { id: "all", onOff: true, label: p.all.label, value: onOff(choice === true), description: p.all.help, act: () => { choose(id, () => withAll(choice !== true)); } },
          ...rows,
        ],
        ...(whole ? { batch: [batch(true), batch(false)] } : {}),
        search: true,
        actions: [{ id: "stop", removes: true, label: p.stop.label, description: p.stop.help, act: async (): Promise<Acted> => { await sessionsOff(id, first.label); return "leave"; } }],
      };
    });
  };

  /** A project's sessions in the list: all of them, then each one, the latest first. */
  const projectPage = async (id: string, label: string, project: ListedProject, listed: Listed): Promise<void> => {
    const p = words.location.sessions.pick;
    await page.list(() => {
      const currentState = sessionState(id);
      if (currentState.kind !== "on") {
        const label = currentState.kind === "unusable" ? words.sync.unusable(settingsPath(agentDir)) : currentState.kind === "removed" ? words.removed : p.stoppedElsewhere;
        return { title: projectName(project), items: [{ id: currentState.kind, label }] };
      }
      const { choice } = currentState;
      const whole = projectState(choice, project.folder, listed) === "all";
      return {
        title: projectName(project),
        items: [
          { id: "project-all", onOff: true, label: p.projectAll.label, value: onOff(whole), description: p.projectAll.help, act: () => { choose(id, (now) => withProjects(now, [project.folder], !whole, listed)); } },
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
   * A location's page. Just after it is added (`added`), the items already on it are turned on for this computer,
   * except those that run as code and those outside the Pi folder, and the notice says so.
   */
  const locationPage = async (id: string, added = false): Promise<void> => {
    const first = loadConfig(agentDir).config.targets[id];
    if (!first) return;
    const list: { manifest?: Manifest; error?: SyncErrorCode | "type" | "options" } = (await readList(id, first)) ?? {};
    const offered = await sessionsOffered(first);
    const reread = async (target: TargetConfig) => Object.assign(list, { manifest: undefined, error: undefined }, (await readList(id, target)) ?? {});
    if (added) {
      const found = list.manifest && !list.manifest.unusable ? list.manifest.items : [];
      // What another computer added outside the Pi folder, or what runs as code, waits for the user to turn it on.
      const outside = found.filter((item) => inHome(item.path));
      const code = found.filter((item) => !inHome(item.path) && runsAsCode(item));
      const on = found.filter((item) => !outside.includes(item) && !code.includes(item));
      if (on.length) setJoined(id, on, true);
      notify(found.length ? `${words.addLocation.addedShort(first.label)} ${words.addLocation.joined(on.length, first.label, code.length, outside.length)}` : words.addLocation.addedShort(first.label));
    }
    /** Saves new options of the location; says why when they were not saved. */
    const change = async (target: TargetConfig, options: Record<string, unknown>, fresh: boolean): Promise<boolean> => {
      const saved = await changeTarget(agentDir, id, options, fresh);
      if (saved === "busy") notify(words.sync.busy, true);
      else if (saved !== "saved") notify(saveError(saved), true);
      if (saved !== "saved") return false;
      await reread({ ...target, options });
      return true;
    };
    await page.list(() => {
      const currentTarget = locationState(id);
      if (currentTarget.kind !== "ok") {
        return { title: first.label, items: [{ id: currentTarget.kind, label: currentTarget.kind === "unusable" ? words.sync.unusable(settingsPath(agentDir)) : words.removed }] };
      }
      const { target } = currentTarget;
      const pending = target.pending ?? [];
      // A list read with no items and none added here: a sync or a preview has nothing to do, so the page offers only
      // adding some.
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
          if (await removeFromList(id, target, item.id)) { setJoined(id, [item], false); await reread(target); }
        },
      }));
      // Added here, for the next sync: why one would not go on the list is said on its row.
      // One already on the list as it was added (another computer put it there) is only turned on by the sync.
      const states = pending.map((item) => {
        const same = list.manifest?.items.find((one) => one.id === item.id);
        const there = same !== undefined && sameItem(same, item);
        const why = !list.manifest || there ? undefined : same && same.path === item.path ? "different" as const : takenBy(list.manifest, [], [item]);
        return { item, there, why };
      });
      const adds = states.filter((state) => !state.there && !state.why).length;
      const pendingRows = states.map(({ item, there, why }): Option => ({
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
      const sessions: Option[] = offered ? [{
        id: "sessions", label: words.location.sessions.label, opens: true, description: words.location.sessions.help,
        value: target.sessions === undefined ? words.off : target.sessions === true ? words.location.sessions.all : target.sessions.folders.length || target.sessions.files.length ? words.location.sessions.some : words.location.sessions.none,
        act: () => (target.sessions ? pickPage(id) : sessionsPage(id, target.label)),
      }] : [];
      // Also when the list could not be read now (no network): what is added waits for a sync anyway.
      const canEdit = !list.manifest?.unusable;
      const repository = target.type === "git" && typeof target.options.url === "string" ? readRepository(target.options.url) : undefined;
      const signsIn = typeof repository === "object" && repository.kind !== "local";
      const git: Option[] = target.type !== "git" ? [] : [
        { id: "repository", label: words.location.repository(String(target.options.url ?? "")) },
        {
          id: "branch", label: words.location.branch, value: String(target.options.branch ?? "main"),
          act: async () => {
            const typed = (await ui.input(words.location.branchTitle, words.addLocation.branchPlaceholder))?.trim();
            if (!typed || typed === target.options.branch) return;
            if (!isBranchName(typed)) { notify(words.addLocation.badBranch, true); return; }
            if (await change(target, { ...target.options, branch: typed }, true)) notify(words.location.branchChanged(typed));
          },
        },
      ];
      // After a sync, the list is read again: another computer may have changed it.
      const syncActions: Option[] = [
        {
          id: "sync", label: adds ? words.syncNow.adds(adds) : words.syncNow.label, description: adds ? words.syncNow.helpAdds : words.syncNow.helpOne,
          act: async (): Promise<Acted> => { const done = await syncNow(id); await reread(target); return done; },
        },
        { id: "preview", label: words.preview.label, description: words.preview.help, opens: true, act: async (): Promise<Acted> => { if (await preview(id) !== "quit") await reread(target); } },
      ];
      return {
        title: target.label,
        items: [...git, ...notes, ...rows, ...pendingRows, ...sessions],
        actions: [
          ...(empty || pending.length ? [] : syncActions),
          ...(canEdit ? [
            { id: "template", label: words.location.addTemplate.label, description: words.location.addTemplate.help, opens: true, act: async (): Promise<Acted> => {
              await page.list(() => ({
                title: words.templates.title,
                items: TEMPLATES.map((template): Option => ({ id: template.id, label: words.templates.names[template.id]!, description: words.templates.help[template.id]!, opens: true, act: async (): Promise<Acted> => { await templatePage(id, list, template); } })),
              }));
            } },
            { id: "path", label: words.location.addPath.label, description: words.location.addPath.help, opens: true, act: async (): Promise<Acted> => { await addPaths(id, list); } },
          ] : []),
          // With items added here, right below the adding: one key down after adding.
          ...(pending.length ? syncActions : []),
          ...(signsIn ? [{ id: "sign-in", label: words.location.signInAgain.label, description: words.location.signInAgain.help, opens: true, act: async (): Promise<Acted> => {
            const folder = targetFolder(agentDir, id);
            // The sign-in and the URL go together: when the URL is not saved, the sign-in before comes back.
            const restore = keepSignIn(folder);
            const reached = await signInPage(repository as Repository, target.label, folder);
            if (reached && reached.url !== target.options.url) { if (!(await change(target, { ...target.options, url: reached.url }, false))) restore(); }
            else if (reached) await reread(target);
          } }] : []),
          { id: "remove", label: words.location.remove.label, description: words.location.remove.help, opens: true, act: async (): Promise<Acted> => {
            if (!(await ui.confirm(words.location.remove.title(target.label), words.location.remove.message(target.label)))) return;
            const removed = await removeTarget(agentDir, id);
            if (removed === "busy") { notify(words.sync.busy, true); return; }
            if (removed !== "removed") { notify(words.location.remove.failed(target.label, dirname(settingsPath(agentDir))), true); return; }
            return "leave";
          } },
        ],
      };
    });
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
      const copy = () => copyToClipboard(key).then(() => true, () => false);
      let copied = await copy();
      const page_ = keyPage(repository);
      if (page_ && !(await openInBrowser(page_))) notify(s.notOpened(page_), true);
      await page.list(() => ({
        title: s.keyTitle(label),
        items: [
          { id: "copied", label: copied ? s.keyCopied : s.keyNotCopied },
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
    /** Where a sync checks that something is still connected before it reads or writes: the share, or a drive. */
    guard?: string;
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
    /** `false` when the picker was left with `b` or Esc. */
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
      given.guard = given.mount?.point ?? volume;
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
            const target: TargetConfig = { type: "fs", label, options: { folder, ...(given.guard ? { mount: given.guard } : {}) }, joined: [] };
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
