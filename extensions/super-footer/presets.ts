/**
 * The presets and Custom: each is a whole footer, its
 * modules, its look, its colors, its effects. The user picks one and changes it as they like; each keeps its own
 * changes, and goes back to how it came with Restore defaults. Custom starts from a preset, as it is then, or from
 * nothing but the texts of other extensions. The font is about the terminal, and stays outside them.
 *
 * In the file (`super-footer.json`): `use` names the one in use; `presets.<name>` holds only what was changed in it;
 * `presets.custom.from` the preset Custom started from. What is not changed is the preset's own, so a new version's
 * preset reaches the user where they did not change it.
 */
import { type EffectChoice, type Effects, NO_EFFECTS } from "./effects.ts";
import { OTHERS } from "./modules/index.ts";
import type { ModuleOptions } from "./modules/types.ts";
import type { ModuleColor, PaletteName } from "./palettes.ts";
import type { Row } from "./settings.ts";
import type { FillColor } from "./fill-color.ts";
import type { Ends, Fill, Join } from "./skins.ts";

export const PRESET_NAMES = ["minimal", "balanced", "detailed", "dashboard"] as const;
export type PresetName = (typeof PRESET_NAMES)[number];
/** What can be in use: a preset, or the user's own. */
export const PROFILE_NAMES = [...PRESET_NAMES, "custom"] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];

/**
 * One module's own settings; what is not set is the footer's. `color` is
 * the block's, drawn where the module has one, `text` the letters' in a pill, `format` what it shows.
 */
export interface ModuleStyle extends ModuleOptions {
  readonly effect?: EffectChoice;
  /** This module's own block, over the footer's fill. */
  readonly block?: Fill;
  readonly color?: ModuleColor;
  readonly text?: ModuleColor;
  readonly bold?: boolean;
  readonly format?: string;
  /** The footer's effects for this module alone, by its `stateEffects`; one not set follows the footer's switch. */
  readonly effects?: Readonly<Partial<Record<import("./modules/types.ts").Effect, boolean>>>;
}

/** A whole footer: what one preset, or Custom, sets. */
export interface Profile {
  readonly rows: readonly Row[];
  readonly hide: readonly string[];
  readonly priority: Readonly<Record<string, number>>;
  /** What stands behind the items' text; not set: as the join draws it. */
  readonly fill?: Fill;
  readonly palette: PaletteName;
  readonly effects: Effects;
  /** A blank line between two rows: pills of two rows do not touch. The terminal's line height is its own. */
  readonly rowGap: boolean;
  /** Spaces on each side of a pill's text, 0 to 2. */
  readonly padding: number;
  /** How two items meet; not set: a space. */
  readonly join?: Join;
  /** How a block ends where it does not join the next one, toward the screen's edge and toward its middle; one not set: round. */
  readonly ends?: Partial<Ends>;
  /** The color of the blocks' fill: each block's own, or one they share; what is not set is the default. */
  readonly fillColor?: Partial<FillColor>;
  /** Modules with an effect or a color of their own, by id. */
  readonly styles: Readonly<Record<string, ModuleStyle>>;
}

/** The keys a preset's entry in the file may hold; Custom's may hold `from` too. */
export const PROFILE_KEYS: readonly (keyof Profile)[] = ["rows", "hide", "priority", "fill", "palette", "effects", "rowGap", "padding", "fillColor", "join", "ends", "styles"];

/** What every preset shares: the user's own colors, tuned on the color bench, and room between rows. */
const BASE = { hide: [], priority: {}, palette: "studio", rowGap: true, padding: 1, styles: {} } as const;
/** The rainbow and the border: still in the footer, and the border moves only while Pi works. */
const QUIET: Effects = { ...NO_EFFECTS, rainbow: true, border: true };

/** Every preset has `*`: the status texts of other extensions have their place; and the speed. */
export const PRESETS: Readonly<Record<PresetName, Profile>> = {
  minimal: { ...BASE, rows: [{ left: ["cwd", "git.branch"], right: [OTHERS, "speed", "context", "model"] }], effects: NO_EFFECTS },
  // The defaults: two rows, as Pi's own footer has. Plain, Pi's colors, still effects, no
  // Nerd Font: what reads well in any terminal.
  balanced: {
    ...BASE,
    rows: [
      { left: ["cwd", "git.branch", "git.status", "session"], right: ["activity", "model", "thinking"] },
      { left: ["context", "tokens", "cache", "cost", "speed"], right: [OTHERS] },
    ],
    effects: QUIET,
  },
  // Balanced and more: the lines changed, the pull request, the context bar and what is left before compaction, the
  // cost by the hour. Three rows: the work in hand above the input box, the model and the cost below
  // it (one row above, two below).
  detailed: {
    ...BASE,
    rows: [
      { left: ["cwd", "git.branch", "git.status", "git.lines", "pr"], right: ["activity", "elapsed"], above: true },
      { left: ["model", "thinking", "session"], right: ["speed"] },
      { left: ["context.bar", "context", "context.left", "tokens", "cache", "cost", "cost.rate"], right: [OTHERS] },
    ],
    fill: "soft",
    effects: { ...QUIET, flow: true },
  },
  // Three rows, one above the input box, everything, every effect.
  dashboard: {
    ...BASE,
    rows: [
      { left: ["cwd", "git.branch", "git.status", "git.lines", "pr"], right: ["activity", "elapsed"], above: true },
      { left: ["model", "thinking", "provider", "session"], right: ["speed", "turn"] },
      { left: ["context.bar", "context", "context.left", "tokens", "cache"], right: ["cost", "cost.rate", OTHERS] },
    ],
    fill: "soft",
    effects: { rainbow: true, flow: true, shimmer: true, breath: true, border: true },
  },
};

/** Custom started from nothing: one row with the texts of other extensions, which always have a place. */
export const EMPTY: Profile = { ...PRESETS.balanced, rows: [{ left: [], right: [OTHERS] }] };

export const isPresetName = (name: string): name is PresetName => (PRESET_NAMES as readonly string[]).includes(name);
export const isProfileName = (name: string): name is ProfileName => (PROFILE_NAMES as readonly string[]).includes(name);

/** How a preset came, or Custom when it started: the preset it started from, or nothing. */
export const startOf = (name: ProfileName, from: PresetName | undefined): Profile => (name === "custom" ? (from ? PRESETS[from] : EMPTY) : PRESETS[name]);

type Document = Record<string, unknown>;
const entries = (document: Document): Record<string, Document> => {
  const presets = document.presets;
  if (typeof presets === "object" && presets !== null && !Array.isArray(presets)) return presets as Record<string, Document>;
  return (document.presets = {}) as Record<string, Document>;
};
/** The name in use in a settings document: `use`, or balanced. */
export const inUse = (document: Document): ProfileName => (typeof document.use === "string" && isProfileName(document.use) ? document.use : "balanced");

/** The entry of the one in use, to change: what is written there is changed in it alone. */
export function changes(document: Document): Document {
  const all = entries(document);
  const name = inUse(document);
  const entry = all[name];
  if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) return entry;
  return (all[name] = {});
}

const isEntry = (value: unknown): value is Document => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * After a change to the one in use: a preset's entry left empty is taken out, and `presets` when none is left, as
 * Restore defaults does, so a change that takes back the last one writes nothing. Custom's stays: it says Custom started.
 */
export function tidy(document: Document): void {
  const all = entries(document);
  const name = inUse(document);
  if (name !== "custom" && isEntry(all[name]) && !Object.keys(all[name]).length) delete all[name];
  if (!Object.keys(all).length) delete document.presets;
}

/** Puts one in use, with what was changed in it before. */
export function use(document: Document, name: ProfileName): void {
  document.use = name;
}

/** Whether Custom has started: then it can be put in use as it is. */
export const customStarted = (document: Document): boolean => {
  const presets = document.presets;
  return typeof presets === "object" && presets !== null && Object.hasOwn(presets, "custom");
};

/**
 * Starts Custom and puts it in use: from a preset as it is now, with what was changed in it, or from nothing. What
 * Custom held before is replaced.
 */
export function startCustom(document: Document, from: PresetName | undefined): void {
  const all = entries(document);
  const changed = from ? all[from] : undefined;
  const copied = isEntry(changed) && Object.keys(changed).length ? changed : undefined;
  // What it started with is kept apart, for Restore defaults.
  all.custom = { ...(from ? { from } : {}), ...(copied ? { ...structuredClone(copied), start: structuredClone(copied) } : {}) };
  document.use = "custom";
}

/** Takes back every change made to one: a preset is as it came; Custom as it started, with what it started with. */
export function restore(document: Document, name: ProfileName): void {
  const all = entries(document);
  if (name === "custom") {
    const { from, start } = isEntry(all.custom) ? all.custom : {};
    all.custom = { ...(typeof from === "string" ? { from } : {}), ...(isEntry(start) ? { ...structuredClone(start), start } : {}) };
  } else delete all[name];
  if (!Object.keys(all).length) delete document.presets;
}
