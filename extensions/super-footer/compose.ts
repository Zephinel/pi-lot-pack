import type { Words } from "./copy.ts";
import { effectNow, oneMoving, still } from "./effects.ts";
import type { Item, RowItems } from "./layout.ts";
import { fillColorOf } from "./fill-color.ts";
import { MODULES, OTHERS, statusId } from "./modules/index.ts";
import { type FooterModule, type Forms, part, type Part, type Snapshot, type Status } from "./modules/types.ts";
import { parseFormat, renderFormat } from "./format.ts";
import type { ModuleStyle } from "./presets.ts";
import { MAX_COLUMNS, type Segment } from "./protocol.ts";
import { CUSTOM, type Settings } from "./settings.ts";
import { colorRole, ROLES, type Role } from "./palettes.ts";
import { blockOf, dressForms, dressPart, endsWith, type Glyphs, linkOf, type Side } from "./skins.ts";

/** Nerd Font characters only when the settings say so: `auto` is made one or the other before (`withGlyphs`). */
const glyphsOf = (settings: Settings): Glyphs => (settings.glyphs === "nerd" ? "nerd" : "unicode");

/** The user's own modules give way before the core ones, as other extensions' items do. */
const CUSTOM_PRIORITY = 30;

/**
 * A text another extension set, as a module of its own: cut but never hidden, at its
 * place or at `*`, and drawn like every module, with its own color and effect when it has them.
 */
const statusItem = ({ key, text }: Status, settings: Settings): Item => {
  const id = statusId(key);
  // Which text gets its room first when they share a row: the user's priority, as for every module.
  return { id, priority: settings.priority[id] ?? 0, forms: { full: [part(text, "muted")] }, keep: true };
};

/** An item another extension sent through the protocol: cut to `MAX_COLUMNS`, counted when hidden. */
function segmentItem(segment: Segment, settings: Settings): Item {
  return {
    id: segment.id,
    priority: settings.priority[segment.id] ?? segment.priority,
    forms: {
      full: [{ ...part(segment.text, segment.tone), ...(segment.effect ? { effect: segment.effect } : {}) }],
      ...(segment.short ? { short: [{ ...part(segment.short, segment.tone), ...(segment.effect ? { effect: segment.effect } : {}) }] } : {}),
    },
    maxColumns: MAX_COLUMNS,
    counted: true,
  };
}

/**
 * What a module draws from this snapshot: the user's format in place of its full form, its shorter forms kept;
 * else its own forms. A format that leaves no value to show hides the module, and one with a value shows it whatever
 * the module's own form says. The format was read with the settings, so one that does not read is
 * never here.
 */
export function moduleForms(module: FooterModule, from: Snapshot, words: Words, options: ModuleStyle): Forms | undefined {
  const own = module.forms(from, words, options);
  if (options.format === undefined) return own;
  const parsed = parseFormat(options.format, Object.keys(module.values));
  if (!parsed.ok) return own;
  const values = Object.fromEntries(Object.entries(module.values).map(([name, value]) => [name, value(from, words, options)]));
  const full = renderFormat(parsed.nodes, values);
  if (!full) return undefined;
  return { full, ...(own?.short ? { short: own.short } : {}), ...(own?.min ? { min: own.min } : {}) };
}

/** The rows the settings ask for, with what each module and each other extension has to show now. */
/**
 * `fallback`: what a built-in module, or a status a row names, shows when the session gives it nothing (the browser
 * page): every module drawn. `*` holds only what the session has now.
 */
export function compose(snapshot: Snapshot, settings: Settings, words: Words, segments: readonly Segment[] = [], fallback?: Snapshot): RowItems[] {
  const hidden = new Set(settings.hide);
  const named = new Set(settings.rows.flatMap((row) => [...row.left, ...row.right]));
  const placedStatus = new Map(snapshot.statuses.map((one) => [statusId(one.key), one]));
  const sampleStatus = new Map(fallback?.statuses.map((one) => [statusId(one.key), one]));
  // At `*`: the setStatus texts no row places and the Modules page does not hide, then the items no row names.
  const statuses = snapshot.statuses.filter((one) => !named.has(statusId(one.key)) && !hidden.has(statusId(one.key))).map((one) => statusItem(one, settings));
  const others = [...statuses, ...segments.filter((segment) => !named.has(segment.id) && !hidden.has(segment.id)).map((segment) => segmentItem(segment, settings))];
  const byId = new Map(segments.map((segment) => [segment.id, segment]));
  const items = (ids: readonly string[]): Item[] =>
    ids.flatMap((id) => {
      if (id === OTHERS) return others;
      if (hidden.has(id)) return [];
      const segment = byId.get(id);
      if (segment) return [segmentItem(segment, settings)];
      // A status text placed by itself; nothing while its extension says nothing.
      const said = placedStatus.get(id) ?? sampleStatus.get(id);
      if (said) return [statusItem(said, settings)];
      if (id.startsWith(CUSTOM)) {
        const shown = snapshot.custom.get(id.slice(CUSTOM.length));
        if (!shown) return [];
        const piece = shown === "not allowed" ? part(words.modules.notAllowed(id), "warning") : part(shown.text, shown.tone);
        return [{ id, priority: settings.priority[id] ?? CUSTOM_PRIORITY, forms: { full: [piece] }, maxColumns: MAX_COLUMNS }];
      }
      const module = MODULES.get(id);
      if (!module) return [];
      const options = settings.styles[id] ?? {};
      const forms = moduleForms(module, snapshot, words, options) ?? (fallback && moduleForms(module, fallback, words, options));
      return forms ? [{ id, priority: settings.priority[id] ?? module.priority, forms }] : [];
    });
  /**
   * The footer's effects for one module alone: a state's effect follows the module's switch where it
   * has one, else the footer's. One the module turns on is drawn whatever the footer's switch says, as a module's own
   * effect is; flow still needs the rainbow, and stands still as it where it cannot flow.
   */
  const switched = (piece: Part, own: ModuleStyle["effects"]): Part => {
    const was = piece.effect;
    if (!own || !was || piece.chosen) return piece;
    const rainbowKind = was === "rainbow" || was === "flow";
    if (rainbowKind ? own.rainbow === undefined && own.flow === undefined : own[was] === undefined) return piece;
    const on = (name: keyof typeof own) => own[name] ?? settings.effects[name];
    const now = rainbowKind ? (!on("rainbow") ? undefined : was === "flow" && on("flow") ? "flow" : "rainbow") : on(was) ? was : undefined;
    const { effect: _effect, chosen: _chosen, ...rest } = piece;
    return now ? { ...rest, effect: now, chosen: true } : rest;
  };
  /**
   * A module's own effect: none, or the one chosen on every part, drawn whatever the switches say; its own
   * letter color and bold on every part too.
   */
  const styled = (item: Item): Item => {
    const { effect, text, bold, effects: switches } = settings.styles[item.id] ?? {};
    if (!effect && !text && !bold && !switches) return item;
    const set = (parts: readonly Part[] | undefined) => parts?.map((piece): Part => {
      const own: Part = { ...switched(piece, switches), ...(text ? { letters: text } : {}), ...(bold ? { bold: true } : {}) };
      if (!effect) return own;
      // The module's own effect goes at its own pace, not at the thinking level's.
      const { effect: _was, chosen: _chosen, pace: _pace, ...rest } = own;
      return effect === "none" ? rest : { ...rest, effect, chosen: true };
    });
    return { ...item, forms: { full: set(item.forms.full)!, ...(item.forms.short ? { short: set(item.forms.short)! } : {}), ...(item.forms.min ? { min: set(item.forms.min)! } : {}) } };
  };
  const { join } = settings;
  const shared = fillColorOf(settings.fillColor).color !== "own";
  const how = (side: Side) => ({ glyphs: glyphsOf(settings), side, padding: settings.padding, ...(join ? { join } : {}), shared, ends: endsWith(settings.ends) });
  const moreOn = (count: number, side: Side) => dressPart(part(words.more(count), "dim"), how(side), blockOf(join, settings.fill));
  /** `+1` to `+n` for as many items of other extensions as the row has, in the look, as data (`RowItems.more`). */
  const moreFor = (row: RowItems): RowItems => {
    const counts = Array.from({ length: [...row.left, ...row.right].filter((item) => item.counted).length }, (_, at) => at + 1);
    return counts.length ? { ...row, more: { left: counts.map((count) => moreOn(count, "left")), right: counts.map((count) => moreOn(count, "right")) } } : row;
  };
  const link = linkOf(glyphsOf(settings), join);
  const rows: RowItems[] = settings.rows.map((row) => ({ left: items(row.left).map(styled), right: items(row.right).map(styled), link }));
  // A status text another extension set stays in view unless the settings hide it: with no place for it in the
  // settings, it goes to the last row. The items the protocol sent show only where the settings put them.
  if (!named.has(OTHERS) && statuses.length) {
    const last = rows[rows.length - 1]!;
    rows[rows.length - 1] = { ...last, right: [...statuses.map(styled), ...last.right] };
  }
  // One light or breath among those the footer gives; the rainbow flows beside it, and an effect the user chose
  // for a module is not counted, nor stilled.
  const moving = oneMoving(rows.flatMap((row) => [...row.left, ...row.right]).flatMap((item) => item.forms.full.filter((piece) => !piece.chosen).map((piece) => piece.effect)));
  const stillOf = (piece: Part) => (piece.chosen ? piece.effect : still(piece.effect, moving));
  return rows.map((row) => moreFor({ ...row, left: row.left.map((item) => finish(item, "left")), right: row.right.map((item) => finish(item, "right")) }));

  /** The item in the look, with one light or breath in the whole footer. */
  function finish(item: Item, side: Side): Item {
    const forms = item.forms;
    // A rainbow on a block: the block says so, so that the letters keep their colors (`spectrum`). Asked of
    // `effectNow`, as drawing does: one the switches turn off has no block of its own.
    const block = blockOf(join, settings.fill, settings.styles[item.id]?.block);
    const rainbow = block !== "none" && forms.full.some((piece) => effectNow(stillOf(piece), { on: settings.effects, motion: false, frame: 0 }, piece.chosen) === "rainbow");
    // The user's color for the module, else what its color says. It is the block's: with no block
    // it is not drawn, and the letters take only the text color.
    const color = block === "none" ? undefined : settings.styles[item.id]?.color;
    const own: Role = color ? colorRole(color) : ROLES[item.id] ?? "neutral";
    const role: Role = rainbow ? `spectrum:${own}` : own;
    const fix = (parts: readonly Part[] | undefined) => parts?.map((piece) => ({ ...(piece.effect ? { ...piece, effect: stillOf(piece) } : piece), role }));
    const settled = { full: fix(forms.full)!, ...(forms.short ? { short: fix(forms.short)! } : {}), ...(forms.min ? { min: fix(forms.min)! } : {}) };
    return { ...item, forms: dressForms(settled, how(side), Boolean(color), block) };
  }
}
