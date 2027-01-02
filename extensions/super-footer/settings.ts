import { join } from "node:path";

import { PACKAGE_FOLDER } from "../shared/folder.ts";

import type { Words } from "./copy.ts";
import { editJson, readText, writeText } from "./json-file.ts";
import { convertOldFormats } from "./old-formats.ts";
import { EFFECT_CHOICES, EFFECT_NAMES, type Effects } from "./effects.ts";
import { COLORS, isModuleColor, PALETTE_NAMES, type PaletteName, PI_COLORS, COLOR_TONES } from "./palettes.ts";
import { parseFormat } from "./format.ts";
import { ERROR, WARN } from "./modules/context.ts";
import { FILL_COLORS, type FillColor, fillColorSet, isSliderValue, SLIDER_MOST, SLIDERS } from "./fill-color.ts";
import { DEFAULT_END, DEFAULT_FILL, DEFAULT_JOIN, END_SIDES, type Ends, ENDS, type Fill, FILLS, type Glyphs, type Join, JOINS } from "./skins.ts";
import { customStarted, isPresetName, type ModuleStyle, PRESET_NAMES, PRESETS, PROFILE_KEYS, PROFILE_NAMES, startOf, type PresetName, type Profile, type ProfileName } from "./presets.ts";
import { THINKING_LEVELS, type Tone } from "./modules/types.ts";
import { PAGE_THEME_CHOICES, type PageThemeChoice } from "./web/themes.ts";
import { isSegmentId, isStatusId, MODULES, OTHERS } from "./modules/index.ts";

/** One row of the footer: module ids from the left edge, and from the right edge. */
export interface Row {
  readonly left: readonly string[];
  readonly right: readonly string[];
  /** Drawn above the input box, where Pi puts extensions' widgets, in place of in the footer. */
  readonly above?: boolean;
}

/**
 * The settings in use: the footer of the preset in use, or of Custom, with what the user changed in it, and what is
 * outside every preset.
 */
export interface Settings extends Profile {
  /** The one in use, and the preset Custom started from (`presets.ts`). */
  readonly use: ProfileName;
  readonly from?: PresetName;
  /** Custom has started: it can be put in use as it is. */
  readonly customStarted: boolean;
  /** The user's own modules, `custom.<name>` in a row: a text, or a command's first line. */
  readonly custom: Readonly<Record<string, Custom>>;
  /**
   * Whether the terminal draws Nerd Font characters: `auto` guesses (`glyphs.ts`),
   * `nerd` or `unicode` say so. The footer draws `auto` as the guess has it; read alone, as `unicode`.
   */
  readonly glyphs: GlyphChoice;
  /** The browser page's own colors (`web/themes.ts`): `auto` as Pi's theme is, light or dark. Not the footer's. */
  readonly pageTheme: PageThemeChoice;
  /** Whether the browser page's footer draws a module with nothing to show now from sample data. Not the terminal's. */
  readonly sampleData: boolean;
}

export type GlyphChoice = "auto" | Glyphs;
const GLYPHS: readonly GlyphChoice[] = ["auto", "nerd", "unicode"];

/** A value as text with every object's keys in order: two settings read from texts in another order compare equal. */
/** What a change from the browser page that writes nothing is: the settings in use as they were, or the file as it was. */
export type Sameness = "settings" | "file";
const inOrder = (value: unknown) => JSON.stringify(value, (_key, one: unknown) => (one && typeof one === "object" && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : one));

/** No file: Balanced, as it came, the Nerd Font guessed. */
export const DEFAULTS: Settings = { use: "balanced", customStarted: false, ...PRESETS.balanced, custom: {}, glyphs: "auto", pageTheme: "peach", sampleData: true };

/** The settings as the footer draws them: `auto` made `nerd` or `unicode` by the guess. */
export const withGlyphs = (settings: Settings, nerdFound: boolean): Settings =>
  settings.glyphs === "auto" ? { ...settings, glyphs: nerdFound ? "nerd" : "unicode" } : settings;

const KEYS = new Set(["use", "presets", "custom", "glyphs", "pageTheme", "sampleData"]);
/** As many rows as Pi's own footer has. */
const MAX_ROWS = 3;

/** The file, relative to Pi's agent folder: in the package's own folder. */
export const SETTINGS_FILE = `${PACKAGE_FOLDER}/super-footer.json`;
export const settingsPath = (agentDir: string): string => join(agentDir, SETTINGS_FILE);

export type Parsed =
  | { readonly ok: true; readonly settings: Settings; readonly unknown: readonly string[] }
  | { readonly ok: false; readonly why: string };

const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

/** Reads a settings document. A wrong value rejects the whole file; a key it does not know is only reported. */
export function parseSettings(text: string, words: Words): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, why: words.settings.notJson };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { ok: false, why: words.settings.notObject };
  const document = data as Record<string, unknown>;
  convertOldFormats(document);
  const unknown = Object.keys(document).filter((key) => !KEYS.has(key));
  const custom: Record<string, Custom> = {};
  if (document.custom !== undefined) {
    const value = document.custom;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, why: words.settings.custom };
    for (const [name, entry] of Object.entries(value)) {
      const read = readCustom(name, entry);
      if (!read) return { ok: false, why: words.settings.customEntry(name) };
      custom[name] = read;
    }
  }
  // A name with a dot that is not built in is an item of another extension: it cannot be checked before it arrives, nor
  // can another extension's status text (`status.<key>`). `custom.` names are the user's own and must be in `custom`.
  const known = (name: string) => MODULES.has(name) || isSegmentId(name) || isStatusId(name) || (name.startsWith(CUSTOM) && Object.hasOwn(custom, name.slice(CUSTOM.length)));

  const glyphs = given(document.glyphs, DEFAULTS.glyphs);
  if (typeof glyphs !== "string" || !(GLYPHS as readonly string[]).includes(glyphs)) return { ok: false, why: words.settings.choice("glyphs", GLYPHS) };
  const pageTheme = given(document.pageTheme, DEFAULTS.pageTheme);
  if (typeof pageTheme !== "string" || !(PAGE_THEME_CHOICES as readonly string[]).includes(pageTheme)) return { ok: false, why: words.settings.choice("pageTheme", PAGE_THEME_CHOICES) };
  const sampleData = given(document.sampleData, DEFAULTS.sampleData);
  if (typeof sampleData !== "boolean") return { ok: false, why: words.settings.sampleData };
  const use = given(document.use, DEFAULTS.use);
  if (typeof use !== "string" || !(PROFILE_NAMES as readonly string[]).includes(use)) return { ok: false, why: words.settings.choice("use", PROFILE_NAMES) };

  // Every entry is read, the ones not in use too: a wrong value is found when it is written, not when it is chosen.
  const presets = given(document.presets, {});
  if (typeof presets !== "object" || presets === null || Array.isArray(presets)) return { ok: false, why: words.settings.presets(PROFILE_NAMES) };
  let profile: Profile | undefined;
  let from: PresetName | undefined;
  for (const name of Object.keys(presets)) if (!(PROFILE_NAMES as readonly string[]).includes(name)) return { ok: false, why: words.settings.presets(PROFILE_NAMES) };
  for (const name of PROFILE_NAMES) {
    const entry = given((presets as Record<string, unknown>)[name], {});
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return { ok: false, why: words.settings.presets(PROFILE_NAMES) };
    const changed = entry as Record<string, unknown>;
    let start: PresetName | undefined;
    if (name === "custom" && changed.from !== undefined) {
      if (typeof changed.from !== "string" || !isPresetName(changed.from)) return { ok: false, why: words.settings.inPreset(name, words.settings.choice("from", PRESET_NAMES)) };
      start = changed.from;
    }
    for (const key of Object.keys(changed)) if (!(PROFILE_KEYS as readonly string[]).includes(key) && !(name === "custom" && (key === "from" || key === "start"))) unknown.push(`presets.${name}.${key}`);
    // What Custom started with, for Restore defaults: read as its changes are, so a wrong one is told now.
    if (name === "custom" && changed.start !== undefined) {
      const kept = changed.start;
      if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return { ok: false, why: words.settings.inPreset(name, words.settings.start) };
      // A key it does not know came with the preset's changes: told, as there, and kept.
      for (const key of Object.keys(kept)) if (!(PROFILE_KEYS as readonly string[]).includes(key)) unknown.push(`presets.${name}.start.${key}`);
      const first = readProfile(kept as Record<string, unknown>, startOf(name, start), known, words, (key) => unknown.push(`presets.${name}.start.${key}`));
      if (typeof first === "string") return { ok: false, why: words.settings.inPresetStart(name, first) };
    }
    const read = readProfile(changed, startOf(name, start), known, words, (key) => unknown.push(`presets.${name}.${key}`));
    if (typeof read === "string") return { ok: false, why: words.settings.inPreset(name, read) };
    if (name === use) { profile = read; from = start; }
  }

  return { ok: true, settings: { use: use as ProfileName, ...(from ? { from } : {}), customStarted: customStarted(document), ...profile!, custom, glyphs: glyphs as GlyphChoice, pageTheme: pageTheme as PageThemeChoice, sampleData }, unknown };
}

/** A key's value, or what it is when the file does not give it: `null` is a value, a wrong one. */
const given = <T>(value: unknown, otherwise: T): unknown => (value === undefined ? otherwise : value);

/** What a row can have. */
const ROW_KEYS = ["left", "right", "above"];

/** A preset's entry read over how the preset came: the whole footer, or why it cannot be used. */
function readProfile(document: Record<string, unknown>, start: Profile, known: (name: string) => boolean, words: Words, unknown: (key: string) => void): Profile | string {
  let rows = start.rows;
  if (document.rows !== undefined) {
    if (!Array.isArray(document.rows) || document.rows.length < 1 || document.rows.length > MAX_ROWS) return words.settings.rows;
    const read: Row[] = [];
    let others = 0;
    // Each name in one place only: two of one module would show it twice, and move twice.
    const placed = new Set<string>();
    for (const [index, row] of document.rows.entries()) {
      if (isObject(row)) for (const key of Object.keys(row)) if (!ROW_KEYS.includes(key)) unknown(`rows[${index}].${key}`);
      const { left = [], right = [], above = false } = (typeof row === "object" && row !== null && !Array.isArray(row) ? row : { left: 0 }) as Record<string, unknown>;
      if (typeof above !== "boolean") return words.settings.row(index);
      if (!isList(left) || !isList(right)) return words.settings.row(index);
      for (const name of [...left, ...right]) {
        if (name === OTHERS) others += 1;
        else if (!known(name)) return words.settings.unknownModule(name);
        else if (placed.has(name)) return words.settings.twice(name);
        placed.add(name);
      }
      read.push(above ? { left, right, above } : { left, right });
    }
    if (others > 1) return words.settings.allOnce;
    rows = read;
  }

  let hide = start.hide;
  if (document.hide !== undefined) {
    if (!isList(document.hide)) return words.settings.hide;
    const wrong = document.hide.find((name) => !known(name));
    if (wrong !== undefined) return words.settings.unknownModule(wrong);
    hide = document.hide;
  }

  let priority = start.priority;
  if (document.priority !== undefined) {
    const value = document.priority;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return words.settings.priority;
    for (const [name, number] of Object.entries(value)) {
      if (!known(name)) return words.settings.unknownModule(name);
      if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 100) return words.settings.priority;
    }
    priority = value as Record<string, number>;
  }

  const choose = <T extends string>(key: "fill" | "palette" | "join", choices: readonly T[], fallback: T): T | string => {
    const value = document[key];
    if (value === undefined) return fallback;
    return typeof value === "string" && (choices as readonly string[]).includes(value) ? (value as T) : `!${words.settings.choice(key, choices)}`;
  };
  const palette = choose("palette", PALETTE_NAMES, start.palette);
  const fill = choose("fill", [...FILLS, DEFAULT_FILL], start.fill ?? DEFAULT_FILL);
  // The default written by hand is as not set, as the page writes it.
  const join = choose("join", JOINS, start.join ?? DEFAULT_JOIN);
  const wrongChoice = [palette, fill, join].find((value) => value.startsWith("!"));
  if (wrongChoice) return wrongChoice.slice(1);

  const rowGap = given(document.rowGap, start.rowGap);
  if (typeof rowGap !== "boolean") return words.settings.rowGap;
  // Each effect on or off; one not named is as the preset has it.
  let effects = start.effects;
  if (document.effects !== undefined) {
    const value = document.effects;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return words.settings.effects(EFFECT_NAMES);
    for (const [name, on] of Object.entries(value)) if (!(EFFECT_NAMES as readonly string[]).includes(name) || typeof on !== "boolean") return words.settings.effects(EFFECT_NAMES);
    effects = { ...start.effects, ...(value as Partial<Effects>) };
  }
  const padding = given(document.padding, start.padding);
  if (padding !== 0 && padding !== 1 && padding !== 2) return words.settings.padding;
  // Each end on its own: one not named is the preset's. The default written by hand is as not set, as the page writes it.
  let ends = start.ends;
  if (document.ends !== undefined) {
    const value = document.ends;
    if (!isObject(value) || !Object.entries(value).every(([side, end]) => (END_SIDES as readonly string[]).includes(side) && (ENDS as readonly unknown[]).includes(end))) return words.settings.ends(END_SIDES, ENDS);
    ends = Object.fromEntries(Object.entries({ ...start.ends, ...value }).filter(([, end]) => end !== DEFAULT_END)) as Partial<Ends>;
  }

  // What is not named is the preset's; a default written by hand is as not set.
  let fillColor = start.fillColor;
  if (document.fillColor !== undefined) {
    const value = document.fillColor;
    const right: Record<string, (one: unknown) => boolean> = { color: (one) => (FILL_COLORS as readonly unknown[]).includes(one), ...Object.fromEntries(SLIDERS.map((name) => [name, isSliderValue])) };
    if (!isObject(value) || !Object.entries(value).every(([key, one]) => Object.hasOwn(right, key) && right[key]!(one))) return words.settings.fillColor(FILL_COLORS, SLIDERS, SLIDER_MOST);
    fillColor = fillColorSet({ ...start.fillColor, ...(value as Partial<FillColor>) });
  }

  // A module's own settings: each entry whole, its keys and values known, a format read now so a wrong
  // one is told here and never breaks a frame.
  let styles = start.styles;
  if (document.styles !== undefined) {
    const value = document.styles;
    const general = words.settings.styles(EFFECT_CHOICES, [...COLORS, ...COLOR_TONES.map((tone) => `<color>-${tone}`), ...PI_COLORS, "#rrggbb"], FILLS);
    if (!isObject(value)) return general;
    const read: Record<string, ModuleStyle> = {};
    for (const [name, entry] of Object.entries(value)) {
      if (!known(name)) return words.settings.unknownModule(name);
      if (!isObject(entry)) return general;
      const why = styleProblem(name, entry, words);
      if (why !== undefined) return why === "" ? general : why;
      read[name] = entry as ModuleStyle;
    }
    styles = read;
  }

  return { rows, hide, priority, ...(fill !== DEFAULT_FILL ? { fill: fill as Fill } : {}), ...(fillColor ? { fillColor } : {}), palette: palette as PaletteName, effects, rowGap, padding, ...(join !== DEFAULT_JOIN ? { join: join as Join } : {}), ...(ends && Object.keys(ends).length ? { ends } : {}), styles };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What is wrong with one module's settings: the words, "" for a key or value of the common kind, or undefined. The keys
 * only some modules read (`ModuleOptions`) are refused for the others.
 */
function styleProblem(id: string, entry: Record<string, unknown>, words: Words): string | undefined {
  const { effect, block, color, text, bold, format, warn, error, levels, effects, ...rest } = entry;
  if (Object.keys(rest).length) return "";
  if (effect !== undefined && !(EFFECT_CHOICES as readonly unknown[]).includes(effect)) return "";
  if (block !== undefined && !(FILLS as readonly unknown[]).includes(block)) return "";
  if ((color !== undefined && !isModuleColor(color)) || (text !== undefined && !isModuleColor(text))) return "";
  if (bold !== undefined && typeof bold !== "boolean") return "";
  const module = MODULES.get(id);
  const options = module?.options ?? [];
  for (const [key, given] of [["warn", warn], ["error", error], ["levels", levels]] as const) if (given !== undefined && !options.includes(key)) return words.settings.noOption(id, key);
  if (warn !== undefined || error !== undefined) {
    const line = (given: unknown) => given === undefined || (typeof given === "number" && Number.isFinite(given) && given >= 0 && given <= 100);
    if (!line(warn) || !line(error) || (warn ?? WARN) >= (error ?? ERROR)) return words.settings.lines(id);
  }
  if (levels !== undefined) {
    const wrong = words.settings.levels(THINKING_LEVELS, EFFECT_CHOICES);
    if (!isObject(levels)) return wrong;
    for (const [level, chosen] of Object.entries(levels)) if (!(THINKING_LEVELS as readonly string[]).includes(level) || !(EFFECT_CHOICES as readonly unknown[]).includes(chosen)) return wrong;
  }
  if (effects !== undefined) {
    // Only the effects its states show, each on or off.
    const names = module?.stateEffects ?? [];
    if (!names.length) return words.settings.noOption(id, "effects");
    if (!isObject(effects) || Object.entries(effects).some(([name, on]) => !(names as readonly string[]).includes(name) || typeof on !== "boolean")) return words.settings.stateEffects(id, names);
  }
  if (format !== undefined) {
    // Only a built-in module has values to show; another extension's text and the user's own are text already.
    if (!module) return words.settings.noOption(id, "format");
    if (typeof format !== "string") return "";
    const names = Object.keys(module.values);
    const parsed = parseFormat(format, names);
    if (!parsed.ok) return words.settings.format(id, parsed.problem, names);
  }
  return undefined;
}

/** A module of the user's own: a fixed text, or the first line a command prints, read again every `every` seconds. */
export type Custom =
  | { readonly text: string; readonly tone: Tone }
  | { readonly cmd: readonly string[]; readonly every: number; readonly tone: Tone };

export const CUSTOM = "custom.";

/** A row places the module and the settings do not hide it: only then does it read or run anything. */
export const placedIn = (settings: Settings, id: string): boolean =>
  !settings.hide.includes(id) && settings.rows.some((row) => row.left.includes(id) || row.right.includes(id));
const CUSTOM_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const TONES: readonly Tone[] = ["text", "muted", "dim", "accent", "success", "warning", "error"];
/** Seconds between two runs of a command, at least, and when the file names none. */
export const EVERY_LEAST = 5;
/** At most a day: a longer wait is past Node's timer limit (about 24.8 days), which then fires every 1 ms. */
export const EVERY_MOST = 86_400;
const EVERY_DEFAULT = 60;

function readCustom(name: string, entry: unknown): Custom | undefined {
  if (!CUSTOM_NAME.test(name) || typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
  const { text, cmd, every = EVERY_DEFAULT, tone = "muted", ...rest } = entry as Record<string, unknown>;
  if (Object.keys(rest).length || !(TONES as readonly unknown[]).includes(tone)) return undefined;
  if (typeof text === "string" && cmd === undefined && text.trim()) return { text, tone: tone as Tone };
  if (text === undefined && isList(cmd) && cmd.length && cmd[0]!.trim() && typeof every === "number" && Number.isFinite(every) && every >= EVERY_LEAST && every <= EVERY_MOST) return { cmd, every, tone: tone as Tone };
  return undefined;
}

/** What a read of the file changed. */
export interface Refresh {
  readonly changed: boolean;
  /** Set when the file could not be used: the reason. The settings stay as they were. */
  readonly rejected?: string;
  /** With `rejected`: false when no file was ever good in this Pi process, so what stays in use is the defaults. */
  readonly kept?: boolean;
  readonly unknown: readonly string[];
}

/**
 * What one Pi process knows about one settings file: the settings in use, the text they came from, and the notices
 * already given. It outlives `/reload` and session switches, which load the extension anew: the last good settings and
 * "said once" are facts of the process, not of one load.
 */
export interface Memory {
  current: Settings;
  /** A file was missing or good once: `current` came from it. */
  good: boolean;
  /** For the check: whether the file was there at the last read, why it was not used, the keys it did not know. */
  exists: boolean;
  problem: string | undefined;
  unknown: readonly string[];
  seen: boolean;
  last: string | undefined;
  /**
   * The text of the file as last read or written here, by any way, as one object: a new one each time another text is
   * seen, the same while the text stays. A change is taken back only while this is still the one its save left, so a
   * text changed away and back is not the same file. An object, not a count: nothing to miscount. The memory is
   * shared by every version of this code in one Pi, across /reload: whatever an earlier one left here, broken or not,
   * stands at most for one sight of a text, and an undo needs the sight its own save took.
   */
  observed: Observation | undefined;
  readonly told: Set<string>;
}

/** One sight of the file's text: `undefined` when the file was seen missing. */
export interface Observation { readonly text: string | undefined }

const MEMORY = Symbol.for("super-footer.settings");

/** What a new Pi process knows of a file: nothing yet. */
export const newMemory = (): Memory => ({ current: DEFAULTS, good: false, exists: false, problem: undefined, unknown: [], seen: false, last: undefined, observed: undefined, told: new Set() });

export function processMemory(file: string): Memory {
  const all = ((globalThis as { [MEMORY]?: Map<string, Memory> })[MEMORY] ??= new Map());
  let memory = all.get(file);
  if (!memory) {
    memory = newMemory();
    all.set(file, memory);
  }
  return memory;
}

/** `change` made to the file in the current format: a save writes the whole file so, also when it was in an earlier one. */
const inCurrentFormat = (change: (document: Record<string, unknown>) => void) => (document: Record<string, unknown>) => {
  convertOldFormats(document);
  change(document);
};

/**
 * The settings in use. A read compares the file's text with the last text read, never its time: a
 * missing file means the defaults, a file that cannot be used leaves the last good settings in place.
 */
export function createSettingsStore(file: string, words: Words, read: (file: string) => string | undefined = readText, memory: Memory = processMemory(file), write: (file: string, text: string) => void = writeText) {
  const rejected = (why: string): Refresh => {
    memory.problem = why;
    return { changed: false, rejected: why, kept: memory.good, unknown: [] };
  };
  const accept = (text: string) => { const parsed = parseSettings(text, words); return parsed.ok ? undefined : parsed.why; };
  /** What was written is in use at once and is the text last read, so the next read does not take it for a change from outside. */
  /**
   * Each text of the file this process reads or writes goes through here, a save's read of what was there before and an
   * undo's read of what is there now too: a text it saw change counts, though it was never
   * taken into use.
   */
  const observe = (text: string | undefined): Observation => {
    const last = memory.observed;
    if (last && last.text === text) return last;
    return (memory.observed = { text });
  };
  const took = (text: string, parsed: Extract<Parsed, { ok: true }>) => {
    memory.seen = true;
    observe(text);
    memory.last = text;
    memory.exists = true;
    memory.problem = undefined;
    memory.unknown = parsed.unknown;
    memory.current = parsed.settings;
    memory.good = true;
    memory.told.clear();
  };
  /** `same`: what a change that writes nothing is, if any: the settings in use as they were, or the file. */
  function saveAs(change: (document: Record<string, unknown>) => void, same: false): Saved;
  function saveAs(change: (document: Record<string, unknown>) => void, same: Sameness): Saved | { readonly ok: true; readonly same: true };
  function saveAs(change: (document: Record<string, unknown>) => void, sameness: Sameness | false): Saved | { readonly ok: true; readonly same: true } {
    let before: string | undefined;
    let same = false;
    const keep = (path: string, text: string) => {
      if (sameness && (sameness === "settings" ? sameSettings : sameFile)(before, text)) { same = true; return; }
      write(path, text);
    };
    const edited = editJson(file, inCurrentFormat(change), accept, (one) => { before = read(one); observe(before); return before; }, keep);
    if (!edited.ok) return { ok: false, why: edited.why === "refused" ? edited.detail : words.settings[edited.why] };
    if (same) return { ok: true, same: true };
    const parsed = parseSettings(edited.text, words);
    if (!parsed.ok) return { ok: false, why: parsed.why };
    took(edited.text, parsed);
    return { ok: true, before, after: edited.text, at: observe(edited.text) };
  }
  /** Whether two texts of the file give the same settings: no file is `{}`, the defaults; one that does not read never does. */
  const sameSettings = (before: string | undefined, after: string) => {
    const was = parseSettings(before ?? "{}", words);
    const now = parseSettings(after, words);
    return was.ok && now.ok && inOrder(was.settings) === inOrder(now.settings);
  };
  /** Whether two texts of the file hold the same, however written, an earlier format as the current one: no file is `{}`. */
  const sameFile = (before: string | undefined, after: string) => {
    try {
      const was = JSON.parse(before ?? "{}");
      if (typeof was === "object" && was !== null && !Array.isArray(was)) convertOldFormats(was);
      return inOrder(was) === inOrder(JSON.parse(after));
    } catch { return false; }
  };
  return {
    file,
    get current(): Settings { return memory.current; },
    /** What the check says about the file. */
    get state(): { readonly exists: boolean; readonly problem: string | undefined; readonly kept: boolean; readonly unknown: readonly string[] } {
      return { exists: memory.exists, problem: memory.problem, kept: memory.good, unknown: memory.unknown };
    },
    /** True the first time a notice comes up since the settings last changed. */
    firstTime(text: string): boolean {
      if (memory.told.has(text)) return false;
      memory.told.add(text);
      return true;
    },
    /**
     * Changes only what `change` changes in the file as it is now, and keeps every other key. The result is written only
     * when it can be used, so a save never puts a file out of use or overwrites one that is not JSON. What is written is
     * in use at once and is the text last read, so the next read does not take it for a change from outside.
     */
    save(change: (document: Record<string, unknown>) => void): Saved {
      return saveAs(change, false);
    },
    /**
     * A change from the browser page, saved as `save` does, except when it comes out the same (`same`): then the file
     * is left as it is, or left absent, and the page's last change stays the one to undo. A choice is the same when the
     * settings in use are (the choice already in use, or inherited from the preset); a change that takes back earlier
     * ones, such as Restore defaults, only when the file is, as a value it takes out can be the preset's own. Read from
     * the file as the save reads it; a file that does not read is written, so a change can still put it right.
     */
    choose(change: (document: Record<string, unknown>) => void, same: Sameness): Saved | { readonly ok: true; readonly same: true } {
      return saveAs(change, same);
    },
    /**
     * Puts the file back as it was before `saved`, only while it is still as that save left it: what
     * changed it since, by hand, in another window or on another page, is never undone. A file there was none of before
     * comes back as one that reads as the defaults, written as a save is, so a link stays a link. What was there before is
     * put back only if it reads: a save never leaves a file out of use.
     */
    /** Whether the file as it was before a save can be put back (`putBack`): none, or one that reads. */
    restorable(before: string | undefined): boolean {
      return before === undefined || parseSettings(before, words).ok;
    },
    putBack(saved: { readonly before: string | undefined; readonly after: string; readonly at: Observation }): { readonly ok: true } | { readonly ok: false; readonly changedSince: true } | { readonly ok: false; readonly why: string; readonly changedSince?: undefined } {
      let now: string | undefined;
      try {
        now = read(file);
      } catch {
        return { ok: false, why: words.settings.unreadable };
      }
      // Seen first, whatever it is: a text read here is a sight of the file even when it ends the undo.
      const seen = observe(now);
      if (now !== saved.after || seen !== saved.at) return { ok: false, changedSince: true };
      const text = saved.before ?? "{}\n";
      const parsed = parseSettings(text, words);
      if (!parsed.ok) return { ok: false, why: parsed.why };
      try {
        write(file, text);
      } catch {
        return { ok: false, why: words.settings.notWritable };
      }
      took(text, parsed);
      return { ok: true };
    },
    /** The settings `change` would make, read from the text last read as a save reads it; nothing is written. */
    tried(change: (document: Record<string, unknown>) => void): { readonly ok: true; readonly settings: Settings } | { readonly ok: false; readonly why: string } {
      const edited = editJson(file, inCurrentFormat(change), accept, () => memory.last, () => {});
      if (!edited.ok) return { ok: false, why: edited.why === "refused" ? edited.detail : words.settings[edited.why] };
      const parsed = parseSettings(edited.text, words);
      return parsed.ok ? { ok: true, settings: parsed.settings } : { ok: false, why: parsed.why };
    },
    /** The file's text as last read or written. */
    get text(): string | undefined { return memory.last; },
    /** The last sight of the file's text (`Memory.observed`): a save is still the file's last while this is its `at`. */
    get at(): Observation | undefined { return memory.observed; },
    refresh(): Refresh {
      let text: string | undefined;
      try {
        text = read(file);
      } catch {
        return rejected(words.settings.unreadable);
      }
      observe(text);
      if (memory.seen && text === memory.last) return { changed: false, unknown: [] };
      memory.seen = true;
      memory.last = text;
      memory.exists = text !== undefined;
      memory.problem = undefined;
      memory.unknown = [];
      if (text === undefined) {
        const changed = memory.current !== DEFAULTS;
        memory.current = DEFAULTS;
        memory.good = true;
        if (changed) memory.told.clear();
        return { changed, unknown: [] };
      }
      const parsed = parseSettings(text, words);
      if (!parsed.ok) return rejected(parsed.why);
      memory.current = parsed.settings;
      memory.good = true;
      memory.unknown = parsed.unknown;
      memory.told.clear();
      return { changed: true, unknown: parsed.unknown };
    },
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;

/** What a save from the menu or a command came to: saved and in use, or why the file was left as it was. */
export type Saved = { readonly ok: true; readonly before: string | undefined; readonly after: string; readonly at: Observation } | { readonly ok: false; readonly why: string };
