/**
 * Super Footer: Pi's footer made of modules in rows that fit the width, with items other extensions send. Each
 * file says how its part works and why.
 */
import { existsSync, realpathSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";

import { type ExtensionAPI, type ExtensionContext, getAgentDir, ProjectTrustStore, type Theme, VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";

import { LEAST, PI_ROWS, sayFooterLines } from "../shared/frame.ts";
import { registerCommand } from "../shared/command.ts";
import { checkLines } from "./check.ts";
import { compose } from "./compose.ts";
import { words } from "./copy.ts";
import { allowedPath } from "./allowed.ts";
import { createExtras, type Extras } from "./extras.ts";
import { createGitStatus, FILTER_ARGS, filterOverrides, GIT_ARGS, GIT_MAX_BUFFER, GIT_TIMEOUT, type GitStatus, LINES_ARGS, locateRepository } from "./git.ts";
import { type Watch, watchGit } from "./git-watch.ts";
import { homeRelative } from "./modules/cwd.ts";
import { isPresetName, PRESET_NAMES, use } from "./presets.ts";
import { createSegments, createStatusSamples, HELLO, SEGMENT, STATUS, SYNC_CHANGED, SYNC_HANDLES, SYNC_HELLO, SYNC_SOURCE, SYNC_VERSION, syncChanged, VERSION } from "./protocol.ts";
import type { Phase, Snapshot, Status } from "./modules/types.ts";
import { readConfigFingerprint, readRepo, repositoryFiles } from "./repo.ts";
import { isConnected } from "./skins.ts";
import { nerdFontLikely } from "./glyphs.ts";
import { createSettingsStore, type Observation, placedIn, type Sameness, SETTINGS_FILE, type Settings, settingsPath, withGlyphs } from "./settings.ts";
import { isNearest, type Place, placeOf } from "./nearest.ts";
import { compactAt, createUsageCache, readSnapshot, statusesOf } from "./state.ts";
import { lineSlot, type LineLook } from "./editor-line.ts";
import { previewLines } from "./preview.ts";
import { changeFor, readAction } from "./web/actions.ts";
import type { WebServer } from "./web/server.ts";
import { createFooterView, type Drawn, FRAME } from "./view.ts";

/** That another extension put its footer in place of this one: said once per Pi process, not again on each `/reload` or session. */
const TOLD_REPLACED = Symbol.for("super-footer.told-replaced");
/** The ids of items other extensions sent in this Pi process: `/reload` clears everything else. */
const SEEN = Symbol.for("super-footer.seen");
/** The turn in which the user asked the skill for a change: only then is a good change said. */
const SKILL = "/skill:super-footer";
/** After these tools the working tree may have changed; after `read` it has not. */
const CHANGES_FILES = new Set(["write", "edit", "bash"]);
/** A path with its links resolved; as given when it does not exist. */
const real = (path: string): string => { try { return realpathSync(path); } catch { return resolve(path); } };

/** How long after a `/reload` the items that answer the hello are gathered into one notice. */
const GATHER = 1500;
/** The key of the widget that holds the rows above the input box. */
const WIDGET = "super-footer";
/** Live speed: shown after this long, at most this often, with tokens guessed at about four characters each. */
const SPEED_AFTER = 0.5;
const SPEED_EVERY = 250;
const CHARS_PER_TOKEN = 4;
/** The rows above the input box are put back at it at most this often; past it, another extension wants the place too. */
const MOVES = 5;
const MOVES_WITHIN = 2000;
/** How long before Pi's tree is searched again for the rows' place, after a search that did not find it. */
const LOOK_AGAIN = 1000;

export interface Options {
  agentDir?: () => string;
  /** Whether the terminal draws Nerd Font characters, for `glyphs: "auto"`; tests give their own. */
  nerdFound?: () => boolean;
  /** Whether Pi runs over SSH, where the browser page is not offered; tests give their own. */
  remote?: () => boolean;
  later?: (work: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
  now?: () => number;
  /** How the repository's git folders are watched; tests give their own. */
  watch?: Watch;
}

/** The machine, read once: its short name, and whether Pi runs over SSH or in a container. */
const HOST = { name: hostname().split(".")[0] ?? "", remote: Boolean(process.env.SSH_CONNECTION || process.env.SSH_CLIENT || process.env.SSH_TTY) };
const CONTAINER = existsSync("/.dockerenv") ? "docker" : existsSync("/run/.containerenv") ? "podman" : undefined;

/** Changes from the page after which no text color is asked about: none to the look, or a whole one the user made before. */
const ASKS_NOTHING: ReadonlySet<string> = new Set(["use", "restore", "readableText", "pageTheme", "sampleData"]);

export default function superFooter(pi: ExtensionAPI, options: Options = {}): void {
  // Every timer of this extension and of its parts is set here: what waits ends with the session, and none is set
  // once it has ended (a wait nobody held asked the old terminal view for a frame).
  const setTimer = options.later ?? ((work, ms) => setTimeout(work, ms));
  const clearTimer = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const waiting = new Set<unknown>();
  let ended = false;
  const later = (work: () => void, ms: number): unknown => {
    if (ended) return undefined;
    const handle: unknown = setTimer(() => { waiting.delete(handle); work(); }, ms);
    waiting.add(handle);
    return handle;
  };
  const cancel = (handle: unknown) => { if (waiting.delete(handle)) clearTimer(handle); };
  const endTimers = () => { ended = true; for (const handle of waiting) clearTimer(handle); waiting.clear(); };
  /** Timers that end together before the session does: a part that Pi takes away ends its own (`dispose`). */
  const timersOf = () => {
    const own = new Set<unknown>();
    return {
      later: (work: () => void, ms: number) => { const handle = later(() => { own.delete(handle); work(); }, ms); if (handle !== undefined) own.add(handle); },
      end: () => { for (const handle of own) cancel(handle); own.clear(); },
    };
  };
  const now = options.now ?? Date.now;
  const remote = options.remote ?? (() => HOST.remote);
  const agentDir = options.agentDir?.() ?? getAgentDir();
  // All state lives here, not at the top of the module: Pi loads the extension anew for each session and /reload, and
  // keeps the module. Only what is a fact of the whole process is in globalThis.
  /** Whether the terminal draws Nerd Font characters, for `glyphs: "auto"`: guessed once, when the extension loads. */
  let nerdGuess: boolean | undefined;
  const nerdFound = () => (nerdGuess ??= (options.nerdFound ?? nerdFontLikely)());
  const store = createSettingsStore(settingsPath(agentDir), words);
  const seen = ((globalThis as { [SEEN]?: Set<string> })[SEEN] ??= new Set());
  let redraw: (() => void) | undefined;
  let pollGit: (() => void) | undefined;
  let git: GitStatus | undefined;
  /** The git folders watched while git status is wanted, so that a change made outside Pi's tools is read too. */
  let gitWatch: { readonly folders: string; readonly stop: () => void } | undefined;
  const unwatchGit = () => { gitWatch?.stop(); gitWatch = undefined; };
  let drawn: (() => Drawn) | undefined;
  /** The same for the rows above the input box, while they are there. */
  let widgetDrawn: (() => Drawn) | undefined;
  let statuses: (() => readonly Status[]) | undefined;
  /** The session as the footer reads it now, for the browser page. */
  let snapshotNow: (() => Snapshot) | undefined;
  /** The browser page's server while it is open, and the session it belongs to. */
  let web: WebServer | undefined;
  let active = false;
  /** The session shown, while the footer is in it: where a sync's change of the settings is read. */
  let shownCtx: ExtensionContext | undefined;
  /** The user asked the skill for a change, in this turn or in one before it (`skillAsked`). */
  let skillTurn = false;
  /** The skill was asked and no change has come yet: it asks the user first, and writes in a later turn. */
  let skillAsked = false;
  let changedInTurn = false;
  let gathered: string[] | undefined;
  let gatherTimer: unknown;
  const running = new Map<string, number>();
  /** Pi works on a turn: moving effects move only then. */
  let busy = false;
  /** What Pi does between tools: what the activity says, and what moves. */
  let phase: Phase | undefined;
  /** Moving effects move while Pi works, and while it compacts, which a /compact does with Pi otherwise idle. */
  const working = () => busy || phase === "compacting";
  let ticking: unknown;
  /**
   * The frame clock runs only while something moving is on screen, and Pi works. What is drawn says it: the switches,
   * and an effect a module has of its own, are already in it.
   */
  /** What the footer and the rows above the input box last drew, as one: whoever asks what was drawn asks here. */
  const drawnNow = (): Drawn | undefined => {
    const parts = [drawn?.(), widgetDrawn?.()].filter((part): part is Drawn => part !== undefined);
    if (!parts.length) return undefined;
    return { width: parts.find((part) => part.width !== undefined)?.width, hidden: parts.flatMap((part) => part.hidden), error: [...new Set(parts.flatMap((part) => (part.error ? [part.error.trim().replace(/\.+$/, "")] : [])).filter(Boolean))].join(", ") || undefined, animated: parts.some((part) => part.animated) };
  };
  const moves = () => active && working() && Boolean(drawnNow()?.animated || lineLook()?.moving);
  const tick = () => {
    ticking = undefined;
    if (!moves()) return;
    redraw?.();
    ticking = later(tick, FRAME);
  };
  const animate = () => { if (ticking === undefined && moves()) ticking = later(tick, FRAME); };
  const stopClock = () => { if (ticking !== undefined) cancel(ticking); ticking = undefined; };
  /** The clock of `time`, `session.time`, `cost.rate` (each minute) and `elapsed` (each second while Pi works). */
  let clock: unknown;
  const wake = () => {
    if (clock !== undefined || !active) return;
    const settings = store.current;
    const at = now();
    const ms = busy && placedIn(settings, "elapsed") ? 1000 - (at % 1000)
      : ["time", "session.time", "cost.rate"].some((id) => placedIn(settings, id)) ? 60_000 - (at % 60_000) : undefined;
    if (ms !== undefined) clock = later(() => { clock = undefined; redraw?.(); }, ms + 5);
  };
  const resetClock = () => { if (clock !== undefined) cancel(clock); clock = undefined; };
  /** The turn going on began then; the last took this long; Pi's last answer came this fast. */
  let turnStarted: number | undefined;
  let lastTurn: number | undefined;
  let answer: { firstAt?: number; chars: number; shownAt: number } | undefined;
  let speed: Snapshot["speed"];
  let extras: Extras | undefined;
  let repo: { operation: string | undefined; worktree: string | undefined } | undefined;
  let inRepo: (() => boolean) | undefined;
  let cwd: string | undefined;
  /** Whether Pi trusts the project of this session (`ctx.isProjectTrusted`). */
  let projectTrusted: (() => boolean) | undefined;
  const trustStore = new ProjectTrustStore(agentDir);
  const savedTrust = new Map<string, string | undefined>();
  /**
   * The folder whose saved Trust decision (Pi's /trust, `trust.json`) covers `path`, as `~/...`; undefined when none
   * does. Pi also trusts a project that has no project settings without asking: that says nothing about the
   * repository's own config, so it does not count. Read once a session: Pi, too, uses a new decision after a restart.
   * A trust file that cannot be read trusts nothing.
   */
  const trustedBy = (path: string): string | undefined => {
    if (!projectTrusted?.()) return undefined;
    if (!savedTrust.has(path)) {
      let entry: ReturnType<ProjectTrustStore["getEntry"]>;
      // Not kept: another Pi holding the file's lock for a moment must not turn this off for the whole session.
      try { entry = trustStore.getEntry(path); } catch { return undefined; }
      savedTrust.set(path, entry?.decision === true ? homeRelative(entry.path, process.env.HOME && real(process.env.HOME)) : undefined);
    }
    return savedTrust.get(path);
  };
  /**
   * The folder Pi trusts that `pr` runs gh under: the repository's folder and every git folder it uses must be trusted,
   * as gh runs git there with the repository's own config, without the protection git status has.
   */
  const repositoryTrust = (): { readonly trusted: string } | { readonly outside: string } | undefined => {
    if (cwd === undefined) return undefined;
    const repository = locateRepository(real(cwd), repositoryFiles);
    if (!repository) return undefined;
    const trust = (path: string) => trustedBy(real(path));
    const root = trust(repository.root);
    if (root === undefined) return undefined;
    // The project is trusted, but a git folder it uses is not (a worktree's main repository, a separate git folder).
    const outside = repository.folders.find((folder) => trust(folder) === undefined);
    return outside === undefined ? { trusted: root } : { outside: homeRelative(real(outside), process.env.HOME && real(process.env.HOME)) };
  };
  const trustedHere = () => { const found = repositoryTrust(); return found && "trusted" in found ? found.trusted : undefined; };
  /** The folder itself is trusted: a runtime's version may be asked there. */
  const folderTrusted = () => cwd !== undefined && trustedBy(real(cwd)) !== undefined;
  /** What `/super-footer check` says of trust: the folder Pi trusts and what runs, or what does not run and why. */
  const checkTrust = () => {
    const repository = inRepo?.() ? repositoryTrust() : undefined;
    const trusted = inRepo?.() ? trustedHere() : cwd !== undefined ? trustedBy(real(cwd)) : undefined;
    return { trusted, runs: inRepo?.() ? ["pr", "runtime"] : ["runtime"], outside: repository && "outside" in repository ? repository.outside : undefined, untrusted: untrustedHere() };
  };
  /** The modules that could show something here but do not run, because Pi does not trust the project. */
  const untrustedHere = (): string[] => [...(inRepo?.() && !trustedHere() ? ["pr"] : []), ...(folderTrusted() ? [] : ["runtime"])];
  /** What the repository's files say: an operation going on, a linked worktree. Reading them runs nothing. */
  const readRepository = (repository: ReturnType<typeof locateRepository>) => {
    repo = repository ? readRepo(repository.folders[0]!, repositoryFiles.kind(join(repository.root, ".git")) === "file", repositoryFiles, words) : undefined;
  };

  const segments = createSegments({
    changed: () => redraw?.(),
    added: (id) => {
      if (gathered && !seen.has(id)) gathered.push(id);
      seen.add(id);
    },
    later,
    cancel,
  });
  // Subscribed at load, before any session starts: an extension that answers a hello is heard.
  pi.events.on(SEGMENT, (data) => segments.receive(data));
  /** For the page in the browser alone: the footer draws only what a status says now. */
  const statusSamples = createStatusSamples();
  pi.events.on(STATUS, (data) => statusSamples.receive(data));
  // A sync that changed the settings file: read it again in the session shown, as a message does. Nothing is watched;
  // what is not this file is not read.
  const handles = () => pi.events.emit(SYNC_HANDLES, { v: SYNC_VERSION, source: SYNC_SOURCE, paths: [SETTINGS_FILE] });
  pi.events.on(SYNC_HELLO, handles);
  handles();
  pi.events.on(SYNC_CHANGED, (data) => {
    try {
      if (shownCtx && syncChanged(data, SETTINGS_FILE)) refresh(shownCtx);
    } catch {
      // A session that ended meanwhile: the next one reads the file when it starts.
    }
  });

  /**
   * Read the settings file again; the footer redraws only when what it uses changed. During a turn
   * that used the skill nothing is told here: the turn's end says how it went, once (`reportSkillTurn`).
   */
  const refresh = (ctx: ExtensionContext) => {
    const result = store.refresh();
    if (result.changed) {
      if (skillTurn) changedInTurn = true;
      // A module that runs programs may have been placed or removed. A row may have moved above the input box.
      pollGit?.();
      syncWidget(ctx); syncEditor();
      redraw?.();
    }
    if (!active || skillTurn) return result;
    // Each notice once until the settings change, also across /reload and sessions (the store keeps it for the process).
    const tell = (text: string) => { if (store.firstTime(text)) ctx.ui.notify(text, "warning"); };
    if (result.rejected) tell(words.notices.badSettings(store.file, result.rejected, result.kept ?? false));
    if (result.unknown.length) tell(words.notices.unknownSettings(store.file, result.unknown));
    return result;
  };

  /** The end of a turn that used the skill: the settings as they are now, said every time. */
  const reportSkillTurn = (ctx: ExtensionContext) => {
    const { problem, kept, unknown } = store.state;
    if (!active) return;
    if (problem) ctx.ui.notify(words.notices.badSettings(store.file, problem, kept), "warning");
    else if (changedInTurn) {
      ctx.ui.notify(words.notices.settingsUsed(store.file), "info");
      if (unknown.length) ctx.ui.notify(words.notices.unknownSettings(store.file, unknown), "warning");
    }
  };

  /**
   * Pi shows one footer, and takes the one it shows away (`dispose`) before it sets another. Taken away while the session
   * runs, it is noted (`taken`): `/reload` also takes it away first and ends the session after, so `session_shutdown`
   * forgets it; any other event of this session means another extension set its own footer, or Pi's (`replaced`). No
   * list of names: whatever extension does it, and only when it does.
   */
  let taken = false;
  let replaced = false;
  const sawReplaced = (ctx: ExtensionContext) => {
    if (!taken) return;
    taken = false;
    replaced = true;
    const flags = globalThis as { [TOLD_REPLACED]?: boolean };
    if (flags[TOLD_REPLACED]) return;
    flags[TOLD_REPLACED] = true;
    ctx.ui.notify(words.notices.replaced, "warning");
  };

  /**
   * The rows above the input box: drawn by a widget of Pi's, from the same rows as the footer, which
   * makes them (`composed`). The widget is there only while a row asks for it.
   */
  let composed: (() => ReturnType<typeof compose>) | undefined;
  /**
   * Pages and the footer share the screen. While another extension's page or question is open, both views draw
   * nothing. While Super Footer's own page is open they stay, to show each change:
   * whole, the page made shorter by the lines they take (`sayFooterLines`, which every page's room reads); on a screen
   * too short for that, without the blank lines, and without fills where two rows stand together, so that pills never
   * touch. Pi says when an extension's page opens and closes (`ui_prompt_start`, `ui_prompt_end`), not for its own
   * pages, which do not use that frame.
   */
  let covered = false;
  let ownPage = false;
  let screenRows = () => 24;
  /** The lines of a side drawn whole: its rows and the blank lines between them. */
  const sideLines = (above: boolean) => {
    const count = store.current.rows.filter((row) => Boolean(row.above) === above).length;
    return count + (store.current.rowGap && count > 1 ? count - 1 : 0);
  };
  const wholeLines = () => sideLines(true) + sideLines(false);
  const whole = () => !ownPage || screenRows() - PI_ROWS - wholeLines() >= LEAST + 2;
  /** The lines both views take now, for the room of a page: none while they make room. */
  const linesNow = () => (!active || covered ? 0 : whole() ? wholeLines() : store.current.rows.length);
  /** The settings as drawn now: tight, a side of two rows or more without fills, when not whole. */
  const drawnSettings = () => {
    const settings = withGlyphs(store.current, nerdFound());
    if (whole()) return settings;
    const together = settings.rows.filter((row) => row.above).length > 1 || settings.rows.filter((row) => !row.above).length > 1;
    if (!together) return settings;
    const { fill: _fill, join, ...rest } = settings;
    // A join of blocks gives way too: the default's spaces stand there instead.
    return { ...rest, ...(join && !isConnected(join) ? { join } : {}), styles: Object.fromEntries(Object.entries(settings.styles).map(([id, { block: _block, ...style }]) => [id, style])) };
  };
  const look = () => ({
    palette: store.current.palette, effects: store.current.effects, fillColor: store.current.fillColor, busy: working(), plain: Boolean(process.env.NO_COLOR),
    rowGap: store.current.rowGap && whole(),
  });
  pi.on("ui_prompt_start", () => { if (ownPage || covered) return; covered = true; redraw?.(); });
  pi.on("ui_prompt_end", () => { if (!covered) return; covered = false; redraw?.(); });
  /**
   * The line under the input box: put on whatever input box is there, another extension's too,
   * and put on again when another extension puts in its own later, while the box is empty (`lineSlot`). One for each
   * session: nothing it waited for is left for the next one.
   */
  let line: ReturnType<typeof lineSlot> | undefined;
  let lookTheme: Theme | undefined;
  const lineShown = () => Boolean(line?.shown()) && store.current.effects.border && !covered;
  const lineLook = (): LineLook | undefined => {
    if (!lineShown() || !working() || !lookTheme || process.env.NO_COLOR) return undefined;
    const mode = lookTheme.getColorMode();
    return { moving: mode === "truecolor", frame: Math.floor(now() / FRAME), mode };
  };
  const syncEditor = () => line?.sync();
  let widget = false;
  /** The component Pi has for the rows above the input box now. */
  let widgetShown: object | undefined;
  /** When the rows were last put back at the input box. */
  let movedBack: number[] = [];
  const syncWidget = (ctx: ExtensionContext) => {
    const wanted = active && store.current.rows.some((row) => row.above);
    if (wanted === widget) return;
    widget = wanted;
    if (!wanted) { widgetDrawn = widgetShown = undefined; ctx.ui.setWidget(WIDGET, undefined); return; }
    ctx.ui.setWidget(WIDGET, (tui, theme) => {
      const above = () => (covered ? [] : (composed?.() ?? []).filter((_, at) => store.current.rows[at]?.above));
      // Its moving effects need the frame clock as the footer's do.
      const view = createFooterView(theme, {
        rows: above,
        fallback: () => "",
        look,
        onDrawn: () => { animate(); wake(); },
      }, () => { if (widgetDrawn === view.drawn) widgetDrawn = undefined; }, now);
      widgetDrawn = view.drawn;
      // Pi draws the rows above the input box in the order they were last set: another extension's lines, set later or
      // set again, come between these rows and the input box. Seen after a frame, the rows are set again, which puts
      // them last (`nearest.ts`).
      let place: Place | undefined;
      let lookAgainAt = 0;
      let asked = false;
      // What the row waits for ends with the row: Pi disposes it when it is taken away or set again.
      const waits = timersOf();
      const shown = {
        render(width: number): readonly string[] {
          const lines = view.render(width);
          if (asked || !lines.length) return lines;
          // Where the row stands is read from Pi's own tree, which is no public interface: whatever goes wrong while
          // reading it, the frame is drawn and the row stays where it is.
          try {
            if (isNearest(place, shown) === undefined && now() >= lookAgainAt) {
              place = placeOf(tui, shown);
              // Not found: Pi's tree is not as it was read. Not looked for on every frame.
              if (!place) lookAgainAt = now() + LOOK_AGAIN;
            }
            if (isNearest(place, shown) !== false) return lines;
          } catch { lookAgainAt = now() + LOOK_AGAIN; return lines; }
          asked = true;
          waits.later(() => {
            if (widgetShown !== shown || !widget) return;
            const at = now();
            movedBack = movedBack.filter((time) => at - time < MOVES_WITHIN);
            // Another extension that does the same would trade places with this one without end: after a few times, wait.
            if (movedBack.length >= MOVES) { waits.later(() => { asked = false; tui.requestRender(); }, MOVES_WITHIN); return; }
            movedBack.push(at);
            widget = false;
            syncWidget(ctx);
          }, 0);
          return lines;
        },
        invalidate: () => view.invalidate(),
        dispose: () => { waits.end(); view.dispose(); },
      };
      widgetShown = shown;
      return shown;
    }, { placement: "aboveEditor" });
  };

  pi.on("session_start", (event, ctx) => {
    ended = false;
    // Pi takes widgets away with the footer on every session switch and /reload.
    widget = false;
    covered = false;
    phase = undefined;
    // A footer only exists in the terminal view; in RPC mode setFooter does nothing and a notice is noise.
    active = ctx.mode === "tui";
    running.clear();
    // What the rows and the line waited for in the session before is not carried over.
    movedBack = [];
    line?.end();
    line = active ? lineSlot(ctx.ui, { look: lineLook, wanted: () => active && store.current.effects.border, later, cancel, now, moves: MOVES, within: MOVES_WITHIN }) : undefined;
    shownCtx = active ? ctx : undefined;
    if (!active) return;
    cwd = ctx.cwd;
    projectTrusted = () => ctx.isProjectTrusted();
    savedTrust.clear();
    refresh(ctx);
    replaced = false;
    const usage = createUsageCache();
    // Pi takes the footer away on every session switch and /reload, so it is set again each time.
    ctx.ui.setFooter((tui, theme, data) => {
      lookTheme = theme;
      screenRows = () => (tui as { terminal?: { rows?: number } }).terminal?.rows ?? 24;
      const unsay = sayFooterLines(linesNow);
      redraw = () => tui.requestRender();
      statuses = () => statusesOf(data);
      let cachedFilters: { readonly fingerprint: string; readonly overrides: readonly string[] | undefined } | undefined;
      const status = createGitStatus({
        run: async (signal) => {
          const how = { cwd: ctx.cwd, timeout: GIT_TIMEOUT, maxBuffer: GIT_MAX_BUFFER, signal };
          // First the repository's filter programs, to switch them off. Not read: no status at all.
          const unknown = { stdout: "", code: 1, killed: false, truncated: false };
          const repository = locateRepository(real(ctx.cwd), repositoryFiles);
          const fingerprint = repository ? readConfigFingerprint(repository.folders.map(real)) : undefined;
          let overrides: readonly string[] | undefined;
          if (fingerprint !== undefined && cachedFilters?.fingerprint === fingerprint) {
            overrides = cachedFilters.overrides;
          } else {
            const filters = await pi.exec("git", [...FILTER_ARGS], how);
            if (signal.aborted || filters.killed || filters.truncated || (filters.code !== 0 && filters.code !== 1)) return unknown;
            overrides = filterOverrides(filters.stdout);
            cachedFilters = fingerprint !== undefined ? { fingerprint, overrides } : undefined;
          }
          if (!overrides) return unknown;
          const statusCmd = [...overrides, ...GIT_ARGS];
          if (!placedIn(store.current, "git.lines")) return pi.exec("git", statusCmd, how);
          // The same filters switched off: a working tree file goes through them to be compared. Run alongside status.
          const [result, lines] = await Promise.all([
            pi.exec("git", statusCmd, how),
            pi.exec("git", [...overrides, ...LINES_ARGS], how),
          ]);
          if (result.code !== 0 || result.killed || result.truncated || signal.aborted) return result;
          return lines.code === 0 && !lines.killed && !lines.truncated ? { ...result, lines: lines.stdout } : result;
        },
        changed: () => tui.requestRender(),
        later,
        cancel,
      });
      git = status;
      const background = createExtras({
        exec: (command, args, how) => pi.exec(command, args, how),
        cwd: ctx.cwd,
        agentDir,
        settings: () => store.current,
        repositoryTrusted: () => trustedHere() !== undefined,
        folderTrusted,
        inRepository: () => data.getGitBranch() !== null,
        has: (name) => existsSync(join(ctx.cwd, name)),
        notify: (text, level) => { if (active) ctx.ui.notify(text, level); },
        changed: () => tui.requestRender(),
        later,
        cancel,
      }, words);
      extras = background;
      // Only in a repository, in any folder: git status and git.lines run only git, with the protection of `GIT_ARGS`.
      // The other background work follows the same events, and runs only where Pi trusts the project.
      pollGit = () => {
        const wanted = data.getGitBranch() !== null && ["git.status", "git.lines"].some((id) => placedIn(store.current, id));
        if (wanted) status.request(); else { cachedFilters = undefined; status.clear(); }
        const repository = cwd !== undefined ? locateRepository(real(cwd), repositoryFiles) : undefined;
        const folders = wanted ? repository?.folders.map(real) : undefined;
        if (gitWatch?.folders !== folders?.join("\n")) {
          unwatchGit();
          if (folders) gitWatch = { folders: folders.join("\n"), stop: watchGit(folders, () => pollGit?.(), { later, cancel, watch: options.watch, lost: () => { gitWatch = undefined; pollGit?.(); } }) };
        }
        readRepository(repository);
        background.update();
      };
      inRepo = () => data.getGitBranch() !== null;
      pollGit();
      const stopBranch = data.onBranchChange(() => { pollGit?.(); tui.requestRender(); });
      // Ready before either view draws: Pi draws the rows above the input box before the footer (// set while the footer drew, they were blank until something else asked for a frame).
      snapshotNow = () => readSnapshot(ctx, data, {
          thinking: pi.getThinkingLevel(), git: status.state, activity: { tools: [...running], ...(phase ? { phase } : {}) }, busy,
          turn: { startedAt: turnStarted, lastMs: lastTurn }, speed, version: PI_VERSION, host: HOST, container: CONTAINER,
          runtime: background.runtime, pr: background.pr, repo, custom: background.customShown(),
          compaction: (pi.getSettings() as { compaction?: Parameters<typeof compactAt>[0] }).compaction,
        }, usage, now());
      composed = () => compose(snapshotNow!(), drawnSettings(), words, segments.list());
      const view = createFooterView(
        theme,
        {
          rows: () => (covered ? [] : (composed?.() ?? []).filter((_, at) => !store.current.rows[at]?.above)),
          fallback: () => `${homeRelative(ctx.sessionManager.getCwd(), process.env.HOME)}  ${ctx.model?.id ?? words.modules.model.none}`,
          look,
          onDrawn: () => { animate(); wake(); },
        },
        () => {
          if (active) taken = true;
          unsay();
          stopBranch();
          unwatchGit();
          status.dispose();
          background.dispose();
          stopClock();
          resetClock();
          redraw = pollGit = statuses = drawn = inRepo = composed = snapshotNow = undefined;
          if (git === status) git = undefined;
          if (extras === background) extras = undefined;
        },
        now,
      );
      drawn = view.drawn;
      // Each frame Pi draws, the input box is looked at: one put in since by another extension gets the line.
      const render = view.render.bind(view);
      view.render = (width: number) => { line?.frame(); return render(width); };
      return view;
    });
    // After a /reload, the items that answer are new to this load but most were shown before: only those this process
    // has not seen are told, in one notice. At the first start they are only noted.
    if (event.reason === "reload") {
      gathered = [];
      gatherTimer = later(() => {
        const ids = gathered ?? [];
        gathered = undefined;
        if (active && ids.length) ctx.ui.notify(words.notices.newSegments(ids), "info");
      }, GATHER);
    }
    syncWidget(ctx); syncEditor();
    pi.events.emit(HELLO, { v: VERSION });
  });

  pi.on("input", (event, ctx) => {
    // What changed before the skill was asked is not its work: read first, then mark the turn. A message that starts a
    // turn sets the mark either way, so a turn that never ran (no model, no key) leaves no mark behind; a message sent
    // while Pi works joins the turn and keeps it (verify round of phase 2).
    sawReplaced(ctx);
    refresh(ctx);
    if (!event.streamingBehavior) {
      skillTurn = skillAsked || event.text.trimStart().startsWith(SKILL);
      changedInTurn = false;
    }
  });
  pi.on("agent_start", (_event, ctx) => { sawReplaced(ctx); busy = true; turnStarted = now(); resetClock(); redraw?.(); });
  // The speed of Pi's answer, live while it writes: from the first character, not from the request,
  // so the wait before Pi starts does not count. While it writes, tokens are guessed from the characters (Pi gives the
  // count only at the end); at the end the count is Pi's own.
  const setPhase = (next: Phase | undefined) => { if (next === phase) return; phase = next; redraw?.(); };
  pi.on("before_provider_request", () => setPhase("waiting"));
  pi.on("session_before_compact", () => setPhase("compacting"));
  pi.on("session_compact", () => setPhase(undefined));
  pi.on("session_compact_failed", () => setPhase(undefined));
  pi.on("message_start", (event) => { if ((event.message as { role?: string }).role === "assistant") answer = { chars: 0, shownAt: 0 }; });
  pi.on("message_update", (event) => {
    const streamed = event.assistantMessageEvent as { type?: string; delta?: unknown } | undefined;
    if (streamed?.type?.startsWith("thinking_")) setPhase("thinking");
    else if (streamed?.type?.startsWith("text_") || streamed?.type?.startsWith("toolcall_")) setPhase("writing");
    const delta = streamed?.delta;
    if (!answer || typeof delta !== "string" || !delta) return;
    const at = now();
    answer.firstAt ??= at;
    answer.chars += delta.length;
    const seconds = (at - answer.firstAt) / 1000;
    if (seconds < SPEED_AFTER || at - answer.shownAt < SPEED_EVERY) return;
    answer.shownAt = at;
    speed = { perSecond: answer.chars / CHARS_PER_TOKEN / seconds, now: true };
    redraw?.();
  });
  pi.on("message_end", (event) => {
    const message = event.message as { role?: string; usage?: { output?: number } };
    if (message.role !== "assistant") return;
    setPhase(undefined);
    if (!answer) return;
    const { firstAt: first, chars } = answer;
    answer = undefined;
    const seconds = first === undefined ? 0 : (now() - first) / 1000;
    // The answer is over, so the speed is no longer live whatever happened (after a stop it stayed
    // marked live). Pi's count when the answer ended normally; after a stop or an error, the guess from what came.
    const ended = (event.message as { stopReason?: string }).stopReason;
    const counted = ended !== "aborted" && ended !== "error" ? message.usage?.output : undefined;
    if (seconds > 0 && counted) speed = { perSecond: counted / seconds, now: false };
    else if (seconds > 0 && chars) speed = { perSecond: chars / CHARS_PER_TOKEN / seconds, now: false };
    else if (speed?.now) speed = { ...speed, now: false };
    redraw?.();
  });
  pi.on("agent_settled", (_event, ctx) => {
    busy = false;
    if (phase !== "compacting") phase = undefined;
    if (turnStarted !== undefined) lastTurn = now() - turnStarted;
    turnStarted = undefined;
    stopClock();
    resetClock();
    refresh(ctx);
    if (skillTurn) reportSkillTurn(ctx);
    skillAsked = skillTurn && !changedInTurn && !store.state.problem;
    skillTurn = false;
    changedInTurn = false;
    running.clear();
    pollGit?.();
    redraw?.();
  });

  pi.on("tool_execution_start", (event) => {
    running.set(event.toolName, (running.get(event.toolName) ?? 0) + 1);
    redraw?.();
  });
  pi.on("tool_execution_end", (event) => {
    const left = (running.get(event.toolName) ?? 1) - 1;
    if (left > 0) running.set(event.toolName, left);
    else running.delete(event.toolName);
    if (CHANGES_FILES.has(event.toolName)) pollGit?.();
    redraw?.();
  });
  pi.on("model_select", (_event, ctx) => { sawReplaced(ctx); redraw?.(); });
  pi.on("thinking_level_select", () => redraw?.());
  pi.on("session_info_changed", () => redraw?.());

  pi.on("session_shutdown", () => {
    active = false;
    shownCtx = undefined;
    // Pi took the footer away for /reload: not another extension.
    taken = false;
    endTimers();
    widget = false;
    widgetDrawn = undefined;
    line?.end();
    line = undefined;
    movedBack = [];
    busy = false;
    phase = undefined;
    stopClock();
    resetClock();
    skillTurn = skillAsked = changedInTurn = false;
    git?.dispose();
    unwatchGit();
    extras?.dispose();
    segments.dispose();
    if (gatherTimer !== undefined) cancel(gatherTimer);
    gathered = undefined;
    redraw = pollGit = undefined;
    web?.close();
    web = undefined;
  });

  registerCommand(pi, "super-footer", "super-footer", {
    description: words.command.description,
    // A whole choice offers nothing: with a list open, Pi's editor takes Enter to fill in the choice, not to run the command.
    getArgumentCompletions: (prefix: string) => {
      const choices = prefix.startsWith("preset ")
        ? PRESET_NAMES.map((name) => ({ value: `preset ${name}`, label: name, description: words.menu.presets[name].help }))
        : (["check", "web", "preset"] as const).map((name) => ({ value: name === "preset" ? "preset " : name, label: name, description: words.command.arguments[name] }));
      const fits = choices.filter((choice) => choice.value.startsWith(prefix));
      return fits.some((choice) => choice.value === prefix) || !fits.length ? null : fits;
    },
    handler: async (args, ctx) => {
      sawReplaced(ctx);
      ownPage = true;
      redraw?.();
      try {
        await command(args, ctx);
      } finally {
        ownPage = false;
        redraw?.();
      }
    },
  });

  /** `/super-footer`: its pages and its shortcuts. While it runs, the footer stays under its pages (`ownPage`). */
  async function command(args: string, ctx: ExtensionContext): Promise<void> {
    const [argument = "", name = "", ...rest] = args.trim().split(/\s+/);
    refresh(ctx);
    const check = () => checkLines({
      file: store.file, settings: store.state, layout: store.current, drawn: drawnNow(), segments: segments.list(), statuses: statuses?.() ?? [], replaced,
      ...checkTrust(),
      commands: extras?.commands() ?? [],
    }, words);
    /** A save is in use at once: git status may start or stop, and the footer is drawn with it. */
    const took = () => { pollGit?.(); syncWidget(ctx); syncEditor(); redraw?.(); web?.changed(); };
    const save = (change: (document: Record<string, unknown>) => void) => {
      const saved = store.save(change);
      if (saved.ok) took();
      return saved;
    };
    /** A choice from the browser page: one that leaves the settings as they are writes nothing (`store.choose`). */
    const choose = (change: (document: Record<string, unknown>) => void, same: Sameness) => {
      const saved = store.choose(change, same);
      if (saved.ok && !("same" in saved)) took();
      return saved;
    };
    /**
     * The settings page in the browser: started, or the one open shown again. Its changes go through the same
     * save as this page's. Not over SSH: a browser there cannot reach this machine.
     */
    /** `notify`: where the result is said; the page gives its own, so it shows there. */
    const openWeb = async (notify: (text: string, level: "info" | "warning") => void = (text, level) => ctx.ui.notify(text, level)) => {
      let server = web;
      if (!server) {
        const { startWebServer } = await import("./web/server.ts");
        const { frameNow, newlyUnreadable, stateOf, unreadableNow, variantsNow } = await import("./web/state.ts");
        /**
         * The page's last change, to take back: only its own, so a change made since in the terminal, in
         * another window or in the file is never undone from it (`putBack`). It goes with the page's server.
         */
        const lasts = new Map<string, { readonly id: number; readonly before: string | undefined; readonly after: string; readonly at: Observation }>();
        /** Over the server's life, never used twice: a notice's Undo cannot name a later change. */
        let numbered = 0;
        /** A change the page only looks at, read as a save would read it; the last one is kept, as a frame comes every 80 ms. */
        let looked: { readonly key: string; readonly text: string | undefined; readonly settings: Settings | undefined } | undefined;
        const lookedAt = (body: unknown): { readonly settings: Settings } | { readonly why: string } => {
          const action = readAction(body);
          if (!action || action.type === "undo") return { why: words.web.refused.unknown };
          const change = changeFor(action, store.current);
          if ("refused" in change) return { why: words.web.refused[change.refused] };
          const tried = store.tried(change.change);
          return tried.ok ? { settings: tried.settings } : { why: words.web.notSaved(tried.why) };
        };
        /** In the terminal's columns: the page shows what the terminal shows. */
        const inputs = (settings: Settings = store.current, page?: string) => {
          const last = page === undefined ? undefined : lasts.get(page);
          if (!lookTheme || !snapshotNow) throw new Error("no footer");
          return {
            theme: lookTheme, settings: withGlyphs(settings, nerdFound()), words, snapshot: snapshotNow(), untrusted: untrustedHere(), segments: segments.list(), statusSamples: statusSamples.list(), width: drawnNow()?.width ?? 120, at: now(), problem: store.state.problem,
            canUndo: last !== undefined && last.after === store.text && last.at === store.at,
          };
        };
        try {
          const started: WebServer = await startWebServer({
            state: (page) => { refresh(ctx); return stateOf(inputs(store.current, page)); },
            frame: (preview) => {
              if (preview === undefined) return frameNow(inputs());
              const key = JSON.stringify(preview);
              if (looked?.key !== key || looked.text !== store.text) {
                const seen = lookedAt(preview);
                looked = { key, text: store.text, settings: "settings" in seen ? seen.settings : undefined };
              }
              return frameNow(inputs(looked.settings));
            },
            variants: (id) => variantsNow(inputs(), id),
            preview: (body) => {
              refresh(ctx);
              const seen = lookedAt(body);
              return "why" in seen ? { ok: false, why: seen.why } : { ok: true };
            },
            act: (body, page) => {
              const action = readAction(body);
              if (!action) return { ok: false, why: words.web.refused.unknown };
              refresh(ctx);
              if (action.type === "undo") {
                const last = lasts.get(page);
                if (!last) return { ok: false, why: words.web.refused.nothingToUndo };
                // A notice about an earlier change: that one is gone, and the later one stays to undo.
                if (action.of !== undefined && action.of !== last.id) return { ok: false, why: words.web.refused.changedSince };
                const undone = store.putBack(last);
                if (!undone.ok) {
                  if (undone.changedSince) lasts.delete(page);
                  return { ok: false, why: undone.changedSince ? words.web.refused.changedSince : words.web.notSaved(undone.why) };
                }
                lasts.delete(page);
                took();
                return { ok: true, changed: true };
              }
              // Measured again as it is now: another window may have made a text read since the page asked.
              const hardNow = action.type === "readableText" && lookTheme && snapshotNow ? unreadableNow(inputs()) : [];
              const change = changeFor(action.type === "readableText" ? { ...action, modules: action.modules.filter((one) => hardNow.includes(one.id)) } : action, store.current);
              if ("refused" in change) return { ok: false, why: words.web.refused[change.refused] };
              const before = ASKS_NOTHING.has(action.type) || !lookTheme || !snapshotNow ? undefined : inputs();
              const saved = choose(change.change, change.same);
              if (!saved.ok) return { ok: false, why: words.web.notSaved(saved.why) };
              // Only a change that changed the settings is one to take back, and only while what was there before can be
              // put back: a choice already in use, or one that changes nothing, keeps the page's last change.
              if ("same" in saved || saved.before === saved.after) return { ok: true, changed: false };
              const hard = before ? newlyUnreadable(before, inputs()) : [];
              const unreadable = hard.length ? { unreadable: hard } : {};
              if (!store.restorable(saved.before)) { lasts.delete(page); return { ok: true, changed: true, ...unreadable }; }
              const id = (numbered += 1);
              lasts.set(page, { id, before: saved.before, after: saved.after, at: saved.at });
              return { ok: true, changed: true, undo: id, ...unreadable };
            },
          }, { onClose: () => { if (web === started) web = undefined; } });
          server = web = started;
        } catch {
          notify(words.web.failed, "warning");
          return;
        }
      }
      const url = server.url;
      const [opener, openArgs]: [string, string[]] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
      const result = await pi.exec(opener, openArgs, { timeout: 10_000 }).catch(() => undefined);
      const opened = result !== undefined && result.code === 0;
      notify(opened ? words.web.opened(url) : words.web.notOpened(url), opened ? "info" : "warning");
    };
    if (argument === "web") {
      if (name) ctx.ui.notify(words.command.unknownArgument(args.trim()), "warning");
      else if (remote()) ctx.ui.notify(words.web.remote, "warning");
      // `pi -p` ends when its messages are done, and the page with it.
      else if (!ctx.hasUI) ctx.ui.notify(words.web.noScreen, "warning");
      else await openWeb();
      return;
    }
    if (argument === "preset") {
      if (!isPresetName(name) || rest.length) {
        ctx.ui.notify(words.command.unknownPreset([name, ...rest].join(" "), PRESET_NAMES), "warning");
        return;
      }
      // The preset in use, with what was changed in it.
      const saved = save((document) => use(document, name));
      ctx.ui.notify(saved.ok ? words.notices.presetUsed(name) : words.menu.notSaved(store.file, saved.why), saved.ok ? "info" : "warning");
      return;
    }
    if ((argument && argument !== "check") || (argument === "check" && name)) {
      ctx.ui.notify(words.command.unknownArgument(args.trim()), "warning");
      return;
    }
    // With an argument, or without a terminal view, the check is said in a notice.
    if (argument || ctx.mode !== "tui") {
      ctx.ui.notify([words.check.title, ...check().filter(Boolean)].join("\n"), "info");
      return;
    }
    /** The preview with what other extensions show now. */
    const preview = (width: number) => (lookTheme ? previewLines(lookTheme, withGlyphs(store.current, nerdFound()), words, width, { statuses: statuses?.() ?? [], segments: segments.list() }) : []);
    const { openMenu } = await import("./menu.ts");
    await openMenu(ctx, {
      words, file: store.file, check, save,
      commands: () => extras?.commands() ?? [],
      allow: (cmd, yes, notify) => { if (!extras) throw new Error("no footer"); extras.allow(cmd, yes, notify); },
      mode: () => extras?.mode ?? "ask",
      setMode: (mode, notify) => { if (!extras) throw new Error("no footer"); extras.setMode(mode, notify); },
      allowedFile: allowedPath(agentDir),
      preview,
      nerdFound: nerdFound(),
      ...(remote() ? {} : { openWeb }),
      read: () => { refresh(ctx); return { settings: store.current, problem: store.state.problem }; },
    });
  }
}
