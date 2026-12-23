/**
 * What the browser page asks for, as a change to the settings document: the same changes the terminal pages make
 * (`menu.ts`, `layout-edit.ts`, `presets.ts`), into the one in use. Pure: the caller saves through the one settings
 * store, which reads the result as every settings file is read and refuses a change that makes it unusable.
 */
import { createHash } from "node:crypto";

import { EFFECT_CHOICES, EFFECT_NAMES } from "../effects.ts";
import { FORMAT_MOST } from "../format.ts";
import { addRow, MOST_ROWS, putAway, whereIs, withOthers } from "../layout-edit.ts";
import { MODULES, OTHERS } from "../modules/index.ts";
import { THINKING_LEVELS } from "../modules/types.ts";
import { isModuleColor, PALETTE_NAMES } from "../palettes.ts";
import { FILL_COLORS, type FillColor, fillColorOf, fillColorSet, isSliderValue } from "../fill-color.ts";
import { changes, isPresetName, isProfileName, restore, startCustom, startOf, tidy, use } from "../presets.ts";
import { CUSTOM, DEFAULTS, type Row, type Sameness, type Settings } from "../settings.ts";
import { BLOCK_FILLS, DEFAULT_END, DEFAULT_FILL, DEFAULT_JOIN, type End, END_SIDES, type EndSide, ENDS, FILLS, type Fill, type Join, JOINS } from "../skins.ts";
import { PAGE_THEME_CHOICES, type PageThemeChoice } from "./themes.ts";

type Document = Record<string, unknown>;
export const PADDINGS = [0, 1, 2] as const;

/** One step the page asks for. Anything else is refused before it touches the document. */
export type Action =
  | { readonly type: "move"; readonly id: string; readonly row: number; readonly side: "left" | "right"; readonly index: number; readonly aimed: string }
  | { readonly type: "takeOut"; readonly id: string }
  | { readonly type: "show"; readonly id: string; readonly shown: boolean }
  | { readonly type: "addRow"; readonly above: boolean }
  | { readonly type: "removeRow"; readonly row: number; readonly aimed: string }
  /** A module's own color, and the fill it was picked under with it (null: the footer's): one change, so one Undo. */
  | { readonly type: "color"; readonly id: string; readonly color: string | null; readonly block: Fill | null }
  | { readonly type: "effect"; readonly id: string; readonly effect: string | null }
  | { readonly type: "restoreModule"; readonly id: string }
  | { readonly type: "text"; readonly id: string; readonly color: string | null }
  /**
   * Takes the user's text color out of these modules: the footer then picks one that reads, whatever the block. Only
   * while it is the color the page asked about: another window may have set another one since.
   */
  | { readonly type: "readableText"; readonly modules: readonly { readonly id: string; readonly color: string }[] }
  | { readonly type: "bold"; readonly id: string; readonly on: boolean }
  | { readonly type: "format"; readonly id: string; readonly format: string | null }
  | { readonly type: "lines"; readonly id: string; readonly warn: number | null; readonly error: number | null }
  | { readonly type: "level"; readonly id: string; readonly level: string; readonly effect: string | null }
  | { readonly type: "stateEffect"; readonly id: string; readonly name: string; readonly on: boolean | null }
  | { readonly type: "palette"; readonly palette: string }
  | { readonly type: "switch"; readonly name: string; readonly on: boolean }
  | { readonly type: "rowGap"; readonly on: boolean }
  | { readonly type: "padding"; readonly padding: number }
  | { readonly type: "use"; readonly name: string }
  | { readonly type: "restore" }
  | { readonly type: "fill"; readonly fill: Fill | null }
  | { readonly type: "join"; readonly join: Join }
  | { readonly type: "ends"; readonly side: EndSide; readonly end: End }
  /** The blocks' color, and the fill it was picked under with it: one change, so one Undo. */
  | { readonly type: "fillColor"; readonly fill: Fill; readonly set: Partial<FillColor> }
  | { readonly type: "block"; readonly id: string; readonly block: Fill | null }
  /** The page's own colors: outside every preset, so Restore defaults and another preset keep it. */
  | { readonly type: "pageTheme"; readonly theme: PageThemeChoice }
  | { readonly type: "sampleData"; readonly on: boolean }
  /**
   * Takes back the page's last change: not a change of its own, so the caller does it, never `changeFor`.
   * `of`: the change a notice is about; then it is taken back only while it is still the page's last.
   */
  | { readonly type: "undo"; readonly of?: number };
/** What `changeFor` makes a change of. */
export type Change = Exclude<Action, { readonly type: "undo" }>;

/** Why an action was not taken: a word key of `copy.ts`'s `web.refused`. */
export type Refusal = "unknown" | "othersStay" | "tooMany" | "lastRow" | "rowsChanged";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, most = 200): value is string => typeof value === "string" && value.length > 0 && value.length <= most;
const whole = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1000;
const yesNo = (value: unknown): value is boolean => typeof value === "boolean";
const fillOrNull = (value: unknown): value is Fill | null => value === null || (FILLS as readonly unknown[]).includes(value);
const blockFill = (value: unknown): value is Fill => (BLOCK_FILLS as readonly unknown[]).includes(value);
/**
 * A row's key: what a positional action names it by. A row's number means the row the page drew, so the action says
 * which row that was (the page has each key from Pi's state), in a few letters however long the row is.
 */
export const rowKey = (row: Row): string => createHash("sha256").update(JSON.stringify([row.left, row.right, Boolean(row.above)])).digest("hex").slice(0, 16);
const aimedKey = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{16}$/.test(value);
const percentOrNull = (value: unknown): value is number | null => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100);

const FILL_COLOR_KEYS: Readonly<Record<keyof FillColor, (value: unknown) => boolean>> = {
  color: (value) => (FILL_COLORS as readonly unknown[]).includes(value), saturation: isSliderValue, lightness: isSliderValue,
};
const fillColorPart = (value: unknown): value is Partial<FillColor> =>
  isObject(value) && Object.keys(value).length > 0 && Object.entries(value).every(([key, one]) => Object.hasOwn(FILL_COLOR_KEYS, key) && FILL_COLOR_KEYS[key as keyof FillColor](one));

/** The action, if the page sent one this file knows; nothing else is taken. */
export function readAction(value: unknown): Action | undefined {
  if (!isObject(value) || typeof value.type !== "string") return undefined;
  const v = value;
  switch (v.type) {
    case "move": return text(v.id) && whole(v.row) && (v.side === "left" || v.side === "right") && whole(v.index) && aimedKey(v.aimed) ? { type: "move", id: v.id, row: v.row, side: v.side, index: v.index, aimed: v.aimed } : undefined;
    case "takeOut": case "restoreModule": return text(v.id) ? { type: v.type, id: v.id } : undefined;
    case "show": return text(v.id) && yesNo(v.shown) ? { type: "show", id: v.id, shown: v.shown } : undefined;
    case "addRow": return yesNo(v.above) ? { type: "addRow", above: v.above } : undefined;
    case "removeRow": return whole(v.row) && aimedKey(v.aimed) ? { type: "removeRow", row: v.row, aimed: v.aimed } : undefined;
    case "color": return text(v.id) && (v.color === null || isModuleColor(v.color)) && (v.block === null || blockFill(v.block)) ? { type: "color", id: v.id, color: v.color, block: v.block } : undefined;
    case "effect": return text(v.id) && (v.effect === null || (EFFECT_CHOICES as readonly unknown[]).includes(v.effect)) ? { type: "effect", id: v.id, effect: v.effect as string | null } : undefined;
    case "text": return text(v.id) && (v.color === null || isModuleColor(v.color)) ? { type: "text", id: v.id, color: v.color } : undefined;
    case "readableText": return Array.isArray(v.modules) && v.modules.length > 0 && v.modules.every((one) => isObject(one) && text(one.id) && isModuleColor(one.color)) ? { type: "readableText", modules: v.modules.map(({ id, color }) => ({ id, color })) } : undefined;
    case "bold": return text(v.id) && yesNo(v.on) ? { type: "bold", id: v.id, on: v.on } : undefined;
    // What the format says is judged when the settings are read again, with the reason told: here only its shape.
    case "format": return text(v.id) && (v.format === null || (typeof v.format === "string" && v.format.length <= FORMAT_MOST)) ? { type: "format", id: v.id, format: v.format } : undefined;
    case "lines": return text(v.id) && percentOrNull(v.warn) && percentOrNull(v.error) ? { type: "lines", id: v.id, warn: v.warn, error: v.error } : undefined;
    case "level": return text(v.id) && (THINKING_LEVELS as readonly unknown[]).includes(v.level) && (v.effect === null || (EFFECT_CHOICES as readonly unknown[]).includes(v.effect)) ? { type: "level", id: v.id, level: v.level as string, effect: v.effect as string | null } : undefined;
    case "stateEffect": return text(v.id) && typeof v.name === "string" && (MODULES.get(v.id)?.stateEffects as readonly string[] | undefined)?.includes(v.name) && (v.on === null || yesNo(v.on)) ? { type: "stateEffect", id: v.id, name: v.name, on: v.on } : undefined;
    case "palette": return (PALETTE_NAMES as readonly unknown[]).includes(v.palette) ? { type: "palette", palette: v.palette as string } : undefined;
    case "switch": return (EFFECT_NAMES as readonly unknown[]).includes(v.name) && yesNo(v.on) ? { type: "switch", name: v.name as string, on: v.on } : undefined;
    case "rowGap": return yesNo(v.on) ? { type: "rowGap", on: v.on } : undefined;
    case "padding": return (PADDINGS as readonly unknown[]).includes(v.padding) ? { type: "padding", padding: v.padding as number } : undefined;
    case "use": return text(v.name) && isProfileName(v.name) ? { type: "use", name: v.name } : undefined;
    case "restore": return { type: "restore" };
    case "fill": return fillOrNull(v.fill) ? { type: "fill", fill: v.fill } : undefined;
    case "join": return (JOINS as readonly unknown[]).includes(v.join) ? { type: "join", join: v.join as Join } : undefined;
    case "ends": return (END_SIDES as readonly unknown[]).includes(v.side) && (ENDS as readonly unknown[]).includes(v.end) ? { type: "ends", side: v.side as EndSide, end: v.end as End } : undefined;
    case "fillColor": return blockFill(v.fill) && fillColorPart(v.set) ? { type: "fillColor", fill: v.fill, set: { ...v.set } } : undefined;
    case "block": return text(v.id) && fillOrNull(v.block) ? { type: "block", id: v.id, block: v.block } : undefined;
    case "sampleData": return yesNo(v.on) ? { type: "sampleData", on: v.on } : undefined;
    case "pageTheme": return (PAGE_THEME_CHOICES as readonly unknown[]).includes(v.theme) ? { type: "pageTheme", theme: v.theme as PageThemeChoice } : undefined;
    case "undo": return v.of === undefined ? { type: "undo" } : Number.isSafeInteger(v.of) && (v.of as number) > 0 ? { type: "undo", of: v.of as number } : undefined;
    default: return undefined;
  }
}

/**
 * Whether the row an action names is the one the page aimed at: another window or the terminal may have changed the rows
 * since the page drew them. Only that row: a change to another one leaves the aim right.
 */
const sameRow = (aimed: string, now: Row | undefined) => now !== undefined && rowKey(now) === aimed;

const copyRows = (rows: readonly Row[]): Row[] => rows.map((row) => ({ left: [...row.left], right: [...row.right], ...(row.above ? { above: true } : {}) }));

/**
 * The change for `action` on the settings in use, or why it is not taken. The change writes into the one in use, as
 * the terminal pages do, apart from choosing which one is in use.
 */
/**
 * `same`: when the change writes nothing. A choice, when the settings in use come out as they are; one that takes back
 * earlier changes, only when the file does, as a value it takes out can be the preset's own.
 */
export function changeFor(action: Change, settings: Settings): { readonly change: (document: Document) => void; readonly same: Sameness } | { readonly refused: Refusal } {
  const entry = (change: (one: Document) => void, same: Sameness = "settings") => ({ change: (document: Document) => { change(changes(document)); tidy(document); }, same });
  /** Every preset comes with no module looks of its own (a test holds them to it), so none left is written as none. */
  const putStyles = (one: Document, styles: Record<string, unknown>) => { if (Object.keys(styles).length) one.styles = styles; else delete one.styles; };
  /** What the preset has by itself is not written; what it does not have is, no fill too (`DEFAULT_FILL`). */
  const putFill = (one: Document, fill: Fill | typeof DEFAULT_FILL) => { if (fill === (startOf(settings.use, settings.from).fill ?? DEFAULT_FILL)) delete one.fill; else one.fill = fill; };
  const hidden = settings.hide;
  /**
   * A status text or another extension's item that no row names is drawn at `*`: taken out of the rows, it is hidden
   * too, so it goes to Not shown as a module does.
   */
  const hideGathered = (one: Document, ids: readonly string[]) => {
    const more = ids.filter((id) => id !== OTHERS && !MODULES.has(id) && !id.startsWith(CUSTOM) && !hidden.includes(id));
    if (more.length) one.hide = [...hidden, ...more];
  };
  const styled = (id: string, change: (style: Record<string, unknown>) => void) => entry((one) => {
    const styles: Record<string, unknown> = isObject(one.styles) ? { ...one.styles } : { ...settings.styles };
    const style = { ...(styles[id] as Record<string, unknown> | undefined) };
    change(style);
    if (Object.keys(style).length) styles[id] = style; else delete styles[id];
    putStyles(one, styles);
  });
  const putBlock = (style: Record<string, unknown>, block: Fill | null) => { if (block) style.block = block; else delete style.block; };
  switch (action.type) {
    case "move": {
      if (!sameRow(action.aimed, settings.rows[action.row])) return { refused: "rowsChanged" };
      const target = settings.rows[action.row];
      if (!target) return { refused: "unknown" };
      const rows = copyRows(settings.rows).map((row) => ({ ...row, left: row.left.filter((one) => one !== action.id), right: row.right.filter((one) => one !== action.id) }));
      const list = [...rows[action.row]![action.side]];
      list.splice(Math.min(action.index, list.length), 0, action.id);
      rows[action.row] = { ...rows[action.row]!, [action.side]: list };
      // Put in a row, it is shown again, as on the layout page.
      return entry((one) => { one.rows = rows; if (hidden.includes(action.id)) one.hide = hidden.filter((name) => name !== action.id); });
    }
    case "takeOut": {
      if (action.id === OTHERS) return { refused: "othersStay" };
      const rows = putAway(settings.rows, action.id);
      return rows ? entry((one) => { one.rows = rows; hideGathered(one, [action.id]); }) : { refused: "unknown" };
    }
    case "show": {
      if (!action.shown && action.id === OTHERS) return { refused: "othersStay" };
      return entry((one) => { one.hide = action.shown ? hidden.filter((name) => name !== action.id) : [...hidden.filter((name) => name !== action.id), action.id]; });
    }
    case "addRow": {
      const rows = addRow(settings.rows, action.above);
      return rows ? entry((one) => { one.rows = rows; }) : { refused: "tooMany" };
    }
    case "removeRow": {
      if (!sameRow(action.aimed, settings.rows[action.row])) return { refused: "rowsChanged" };
      const row = settings.rows[action.row];
      if (!row) return { refused: "unknown" };
      if (settings.rows.length <= 1) return { refused: "lastRow" };
      // Its modules go out of the rows, to Not shown; `*` goes where the footer puts it with no
      // place, so other extensions' texts stay in view.
      return entry((one) => { one.rows = withOthers(copyRows(settings.rows).filter((_, at) => at !== action.row)); hideGathered(one, [...row.left, ...row.right]); });
    }
    case "color": return styled(action.id, (style) => { putBlock(style, action.block); if (action.color) style.color = action.color; else delete style.color; });
    case "effect": return styled(action.id, (style) => { if (action.effect) style.effect = action.effect; else delete style.effect; });
    case "text": return styled(action.id, (style) => { if (action.color) style.text = action.color; else delete style.text; });
    case "readableText": return entry((one) => {
      const styles: Record<string, unknown> = { ...settings.styles };
      for (const { id, color } of action.modules) {
        const { text: picked, ...rest } = settings.styles[id] ?? {};
        if (picked !== color) continue;
        if (Object.keys(rest).length) styles[id] = rest; else delete styles[id];
      }
      putStyles(one, styles);
    });
    case "bold": return styled(action.id, (style) => { if (action.on) style.bold = true; else delete style.bold; });
    case "format": return styled(action.id, (style) => { if (action.format) style.format = action.format; else delete style.format; });
    case "lines": return styled(action.id, (style) => {
      if (action.warn === null) delete style.warn; else style.warn = action.warn;
      if (action.error === null) delete style.error; else style.error = action.error;
    });
    case "level": return styled(action.id, (style) => {
      const levels: Record<string, unknown> = { ...(isObject(style.levels) ? style.levels : {}) };
      if (action.effect) levels[action.level] = action.effect; else delete levels[action.level];
      if (Object.keys(levels).length) style.levels = levels; else delete style.levels;
    });
    case "stateEffect": return styled(action.id, (style) => {
      const effects: Record<string, unknown> = { ...(isObject(style.effects) ? style.effects : {}) };
      if (action.on === null) delete effects[action.name]; else effects[action.name] = action.on;
      if (Object.keys(effects).length) style.effects = effects; else delete style.effects;
    });
    case "restoreModule": return entry((one) => {
      if (hidden.includes(action.id)) one.hide = hidden.filter((name) => name !== action.id);
      const styles = { ...settings.styles };
      delete styles[action.id];
      putStyles(one, styles);
    }, "file");
    case "palette": return entry((one) => { one.palette = action.palette; });
    case "switch": return entry((one) => { one.effects = { ...(isObject(one.effects) ? one.effects : {}), [action.name]: action.on }; });
    case "rowGap": return entry((one) => { one.rowGap = action.on; });
    case "padding": return entry((one) => { one.padding = action.padding; });
    case "use": {
      const name = action.name;
      // Custom, the first time, starts from the preset in use as it is now (the terminal page asks; here it is one step).
      if (name === "custom" && !settings.customStarted) return { change: (document) => startCustom(document, isPresetName(settings.use) ? settings.use : undefined), same: "settings" };
      return isProfileName(name) ? { change: (document) => use(document, name), same: "settings" } : { refused: "unknown" };
    }
    case "restore": return { change: (document) => restore(document, settings.use), same: "file" };
    case "fill": return entry((one) => putFill(one, action.fill ?? DEFAULT_FILL));
    case "join": return entry((one) => { if (action.join === (startOf(settings.use, settings.from).join ?? DEFAULT_JOIN)) delete one.join; else one.join = action.join; });
    // A default is not written, and no empty `ends` is left.
    case "ends": return entry((one) => {
      const ends: Record<string, unknown> = { ...(isObject(one.ends) ? one.ends : {}), [action.side]: action.end };
      if (action.end === DEFAULT_END) delete ends[action.side];
      if (Object.keys(ends).length) one.ends = ends; else delete one.ends;
    });
    case "fillColor": return entry((one) => {
      putFill(one, action.fill);
      const was = fillColorOf(settings.fillColor);
      // Another color starts as its set draws it: how far the last one was moved says nothing about it.
      const start = action.set.color !== undefined && action.set.color !== was.color ? {} : was;
      const next = fillColorSet({ ...start, ...action.set });
      if (next) one.fillColor = next; else delete one.fillColor;
    });
    case "block": return styled(action.id, (style) => putBlock(style, action.block));
    case "sampleData": return { change: (document) => { if (action.on === DEFAULTS.sampleData) delete document.sampleData; else document.sampleData = action.on; }, same: "settings" };
    case "pageTheme": return { change: (document) => { if (action.theme === DEFAULTS.pageTheme) delete document.pageTheme; else document.pageTheme = action.theme; }, same: "settings" };
  }
}

/** Whether a row may still be added: the page grays the buttons out. */
export const roomForRow = (settings: Settings): boolean => settings.rows.length < MOST_ROWS;
/** Where a module is placed, for the page: undefined when no row places it. */
export const placeOf = (settings: Settings, id: string) => whereIs(settings.rows, id);
