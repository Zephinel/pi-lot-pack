/**
 * Super Footer's settings written in an earlier format, as it reads them now. Every read goes through here, in memory
 * only: an old file is never rewritten by being read, so a file that syncs between computers changes only when the
 * user changes a setting, and then a save writes the whole file in the current format.
 *
 * A change of format adds its step here, from the format before it; the steps before stay. The names below are the
 * old formats' own and must not follow later changes of the current ones.
 */

type Preset = Record<string, unknown> & {
  skin?: unknown;
  join?: unknown;
  ends?: unknown;
  fill?: unknown;
  merged?: Record<string, unknown>;
  fillColor?: unknown;
  start?: unknown;
};

/** Looks, before there was one: as the join they became. */
const OLD_SKINS: Record<string, { join: string; ends?: string; fill?: string }> = { capsule: { join: "apart" }, powerline: { join: "arrow", ends: "arrow", fill: "solid" } };
/** Joins that had another name, and the ends they had with them. */
const OLD_JOINS: Record<string, { join: string; ends?: string; merged?: Record<string, string> }> = { pill: { join: "apart" }, fade: { join: "merged", ends: "fade" }, "one-color": { join: "merged", merged: { color: "gray", divider: "line" } } };
/** Shapes a block's end had once. */
const GONE_ENDS = new Set(["flame", "pixel", "wave", "honeycomb"]);
/** The presets that come with blocks: until joins were separate or connected by the join `apart`, since then by a fill. */
const BLOCK_PRESETS = new Set(["detailed", "dashboard"]);
/** The joins that had another name: a space was one of four, a slant one of two, and blocks that met at a straight edge `merged`. */
const RENAMED_JOINS: Record<string, string> = { "space-1": "space", "space-2": "space", "space-3": "space", "slant-up": "slant", "slant-down": "slant", merged: "flat" };
/** The joins that stood between texts when a join could still give a block. */
const SEPARATE = new Set<unknown>([undefined, "space", "line", "dashed", "dot", "bullet", "slash", "angle", "bar"]);

const isPreset = (value: unknown): value is Preset => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * One preset's joins as they are now. `apart` was a space that gave each item a block: a soft fill says so now. One color
 * for the blocks was `merged` blocks' alone, with a divider that is gone; it is the fill's now. `old`: the
 * file is from before that, so a join it names between texts had no blocks, where its preset now has a fill.
 */
function fixJoins(preset: Preset, old: boolean, blocksByDefault: boolean): void {
  const was = preset.join;
  if (typeof was === "string" && Object.hasOwn(RENAMED_JOINS, was)) preset.join = RENAMED_JOINS[was];
  if (was === "apart") { delete preset.join; if (!blocksByDefault) preset.fill ??= "soft"; }
  if (preset.merged) {
    const { divider: _divider, ...color } = preset.merged;
    delete preset.merged;
    if (was === "merged" && color.color && color.color !== "own") preset.fillColor = color;
  }
  if (blocksByDefault && preset.fill === undefined && was !== undefined && was !== "apart" && old && SEPARATE.has(preset.join)) preset.fill = "default";
  // Only one that was renamed: `space` written out is in the current format, and says nothing of the file's age.
  if (preset.join === "space" && was !== "space") delete preset.join;
}

function convertAll(document: Record<string, unknown>, old: boolean): string[] {
  const changed: string[] = [];
  const fix = (preset: unknown, where: string, blocksByDefault = false) => {
    if (!isPreset(preset)) return;
    const before = JSON.stringify(preset);
    const look = typeof preset.skin === "string" && Object.hasOwn(OLD_SKINS, preset.skin) ? OLD_SKINS[preset.skin] : undefined;
    delete preset.skin;
    if (isPreset(preset.join)) {
      if (preset.join.plain) preset.join = preset.join.plain;
      else delete preset.join;
    }
    const named = typeof preset.join === "string" && Object.hasOwn(OLD_JOINS, preset.join) ? OLD_JOINS[preset.join] : undefined;
    if (look ?? named) preset.join = (look ?? named)!.join;
    const ends = preset.ends ?? (look ?? named)?.ends;
    if (typeof ends === "string") {
      if (GONE_ENDS.has(ends)) delete preset.ends;
      else preset.ends = { outer: ends === "arrow" ? "flat" : ends, inner: ends };
    }
    if (!look && named?.merged) preset.merged = { ...named.merged };
    if (look?.fill && preset.fill === undefined) preset.fill = look.fill;
    fixJoins(preset, old, blocksByDefault);
    if (JSON.stringify(preset) !== before) changed.push(where);
    fix(preset.start, `${where}.start`, blocksByDefault);
  };
  fix(document, "the top");
  const presets = isPreset(document.presets) ? document.presets : {};
  for (const [name, preset] of Object.entries(presets)) {
    const like = name === "custom" && isPreset(preset) ? preset.from : name;
    fix(preset, `presets.${name}`, typeof like === "string" && BLOCK_PRESETS.has(like));
  }
  return changed;
}

/**
 * The settings `document` changed in place to the current format: no look, one join, each end of a block by itself,
 * and the fill's color. An end's shape that is gone is left out. Says where it changed something; nothing in a file of
 * the current format. One old setting says that all of the file is old: only then is a sign in a preset with a fill
 * (`line`, the same word then and now) known to have stood between texts.
 */
export function convertOldFormats(document: Record<string, unknown>): string[] {
  return convertAll(document, convertAll(structuredClone(document), false).length > 0);
}
