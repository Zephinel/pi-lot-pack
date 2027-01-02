/**
 * What the browser page is sent: the settings in use, every module it can place, each drawn as a chip in the
 * look, the footer as the terminal draws it now, and the words. The page keeps nothing of its own: after each change it
 * is sent this again.
 */
import type { Theme } from "@earendil-works/pi-coding-agent";

import { moduleForms } from "../compose.ts";
import type { Words } from "../copy.ts";
import { EFFECT_CHOICES, EFFECT_NAMES } from "../effects.ts";
import { FORMAT_MOST } from "../format.ts";
import { isStatusId, MODULES, OTHERS, statusId } from "../modules/index.ts";
import { MODULE_GROUPS, type Snapshot, type Status, THINKING_LEVELS } from "../modules/types.ts";
import { SAMPLE } from "../preview.ts";
import { COLOR_TONES, COLORS, MOODS, PALETTE_MOODS, PALETTE_NAMES, PI_COLORS, sourceOf } from "../palettes.ts";
import { PRESET_NAMES } from "../presets.ts";
import type { Segment } from "../protocol.ts";
import { CUSTOM, type Settings } from "../settings.ts";
import { FILL_COLORS, fillColorOf, SLIDERS } from "../fill-color.ts";
import { BLOCK_FILLS, blockOf, CONNECTED_JOINS, DEFAULT_JOIN, END_SIDES, ENDS, endsWith, type Fill, FILLS, SEPARATE_JOINS } from "../skins.ts";
import { PADDINGS, roomForRow, rowKey } from "./actions.ts";
import { AUTO_THEMES, PAGE_THEME_CHOICES, PAGE_THEMES } from "./themes.ts";
import { changes, chipsOf, type Drawing, frameOf, type Frame, lettersOf, paletteSwatches, samplesOf, surroundOf, swatchOf, unreadableIn, variantsOf } from "./render.ts";

export interface Inputs {
  readonly theme: Theme;
  /** The settings in use, the Nerd Font guess made (`withGlyphs`). */
  readonly settings: Settings;
  readonly words: Words;
  /** The session as it is. The page fills in the sample where it has nothing (`withSample`), and says which modules show it. */
  readonly snapshot: Snapshot;
  /** The modules that do not run here because Pi does not trust the project: their sample says so. */
  readonly untrusted?: readonly string[];
  readonly segments: readonly Segment[];
  /** The statuses other extensions said they have now and then, each with an example of its text (`createStatusSamples`). */
  readonly statusSamples?: readonly Status[];
  /** The columns the footer is drawn in: the terminal's, so the page shows what the terminal shows. */
  readonly width: number;
  readonly at: number;
  /** Why the settings file is not in use, when it is not. */
  readonly problem: string | undefined;
  /** Whether the page's last change can be taken back. */
  readonly canUndo?: boolean;
}

/**
 * The session as it is, and the preview's sample where the session has nothing (no pr in a project Pi does not trust,
 * no cost yet): every module has something to show, so every one can be seen and dragged.
 */
function withSample(live: Snapshot): Snapshot {
  const filled: Record<string, unknown> = { ...live };
  for (const [key, value] of Object.entries(SAMPLE)) if (filled[key] === undefined) filled[key] = value;
  return filled as unknown as Snapshot;
}

/** What Pi does in a turn, one after another, so each effect is seen while Pi is idle (breath was never seen). */
const DEMO: readonly Snapshot["activity"][] = [
  { tools: [["bash", 2]] },
  { tools: [], phase: "waiting" },
  { tools: [], phase: "thinking" },
  { tools: [], phase: "writing" },
  { tools: [], phase: "compacting" },
];
/** How full the context is at each step: it fills up to the compaction, and the next turn starts low again. */
const DEMO_FILL: readonly number[] = [20, 45, 70, 90, 97];
/** How long each step of the demo lasts. */
export const DEMO_STEP = 3000;

/** While Pi is idle, the page shows a turn going on, step by step; while Pi works, what it does. */
export function withDemo(snapshot: Snapshot, at: number): Snapshot {
  if (snapshot.busy) return snapshot;
  const step = Math.floor(at / DEMO_STEP) % DEMO.length;
  const window = snapshot.context?.window;
  const percent = DEMO_FILL[step]!;
  return {
    ...snapshot,
    busy: true,
    activity: DEMO[step]!,
    ...(window ? { context: { percent, tokens: Math.round((percent / 100) * window), window } } : {}),
  };
}

/** The sample at the demo's first step: what the cards of `samplesOf` show, one object so they are drawn once. */
const STILL_SAMPLE = withDemo(SAMPLE, 0);

/** Where the page's module library lists a module: other extensions' items and status texts, `*`, the user's own. */
const GROUPS = [...MODULE_GROUPS, "extensions", "custom"] as const;
const groupOf = (id: string): (typeof GROUPS)[number] => MODULES.get(id)?.group ?? (id.startsWith(CUSTOM) ? "custom" : "extensions");

/**
 * What is drawn at `at`. With `sample`: the session, what it has nothing for drawn from the sample, and the demo's step
 * of that moment while Pi is idle. Without: the session as it is, as the terminal draws it, idle too.
 */
const drawingOf = (inputs: Inputs, at = inputs.at, sample = true): Drawing => ({ theme: inputs.theme, settings: inputs.settings, words: inputs.words, snapshot: sample ? withDemo(withSample(inputs.snapshot), at) : inputs.snapshot, sample: sample ? { ...SAMPLE, statuses: inputs.statusSamples ?? [] } : undefined, segments: inputs.segments, width: inputs.width, at });

/**
 * The modules with nothing to show in this session now, read from the session itself, that are drawn from the sample:
 * built-in ones, and statuses said in advance.
 */
const sampledOf = ({ snapshot, words, settings, statusSamples = [] }: Inputs): string[] => {
  const said = new Set(snapshot.statuses.map((one) => one.key));
  return [
    ...[...MODULES.values()].filter((module) => !moduleForms(module, snapshot, words, settings.styles[module.id] ?? {})).map((module) => module.id),
    ...statusSamples.filter((one) => !said.has(one.key)).map((one) => statusId(one.key)),
  ];
};

/** Every module the page can place: the built-in ones, the user's own, other extensions' items and status texts, and `*`. */
function moduleIds(inputs: Inputs): string[] {
  const placed = inputs.settings.rows.flatMap((row) => [...row.left, ...row.right]);
  return [...new Set([
    ...placed,
    ...MODULES.keys(),
    ...Object.keys(inputs.settings.custom).map((name) => `${CUSTOM}${name}`),
    ...inputs.segments.map((segment) => segment.id),
    // By key, whether a status has a text now or not: the library keeps its order as texts come and go.
    ...[...inputs.snapshot.statuses, ...(inputs.statusSamples ?? [])].map((one) => one.key).sort((a, b) => a.localeCompare(b)).map(statusId),
    ...inputs.settings.hide.filter(isStatusId),
    OTHERS,
  ])];
}

/**
 * The page's words: its own (`web`), and those it shares with the terminal pages. They are the same for the whole
 * session, so a panel that draws them is never drawn again because of them. The text that
 * takes a value that changes is in the state (`widthSaid`): JSON carries no functions.
 */
function wordsOf(words: Words) {
  const menu = words.menu;
  const { opened: _opened, notOpened: _notOpened, failed: _failed, remote: _remote, row: _row, width: _width, notSaved: _notSaved, ...plain } = words.web;
  return {
    ...plain,
    presetNames: Object.fromEntries(PRESET_NAMES.map((name) => [name, menu.presets[name].label])),
    presetHelp: Object.fromEntries(PRESET_NAMES.map((name) => [name, menu.presets[name].help])),
    customHelp: menu.customRow.help,
    switches: Object.fromEntries(EFFECT_NAMES.map((name) => [name, menu.effect[name]])),
    colorNames: menu.colorChoice,
    effectNames: menu.effectChoice,
    asDefault: menu.asDefault,
    piTheme: menu.piTheme,
  };
}

const helpOf = (words: Words, id: string): string =>
  words.menu.moduleHelp[id] ?? (id === OTHERS ? words.web.othersHelp : isStatusId(id) ? words.menu.statusHelp(id.slice(id.indexOf(".") + 1)) : id.startsWith(CUSTOM) ? words.menu.customHelp : words.menu.segmentHelp);

/** A module and the text color picked for it, which is hard to read. */
export interface Unreadable { readonly id: string; readonly color: string }

/** The modules whose picked text color is hard to read in the footer as the page shows it, at one fixed moment. */
export const unreadableNow = (inputs: Inputs): string[] => unreadableIn(drawingOf(inputs, 0, inputs.settings.sampleData));

/**
 * The modules a change to the look made hard to read: not those that were before it, unless their text color is what
 * changed. The user chose to keep those.
 */
export function newlyUnreadable(before: Inputs, after: Inputs): Unreadable[] {
  const were = unreadableNow(before);
  return unreadableNow(after)
    .map((id) => ({ id, color: after.settings.styles[id]!.text! }))
    .filter(({ id, color }) => !were.includes(id) || before.settings.styles[id]?.text !== color);
}

/**
 * Everything but the moving footer: sent only when something changed. The chips are drawn at one fixed moment, so a
 * moving effect does not make the state new on every frame; the footer itself comes as frames (`frameNow`).
 */
export function stateOf(inputs: Inputs) {
  const { settings } = inputs;
  const still = drawingOf(inputs, 0);
  const shown = drawingOf(inputs, 0, settings.sampleData);
  const ids = moduleIds(inputs);
  const filled = withSample(inputs.snapshot);
  const sampled = sampledOf(inputs);
  return {
    sampled,
    untrusted: (inputs.untrusted ?? []).filter((id) => sampled.includes(id)),
    words: wordsOf(inputs.words),
    widthSaid: inputs.words.web.width(inputs.width),
    surround: surroundOf(inputs.theme, settings),
    pageTheme: settings.pageTheme,
    sampleData: settings.sampleData,
    pageThemes: PAGE_THEMES,
    autoThemes: AUTO_THEMES,
    width: inputs.width,
    problem: inputs.problem && inputs.words.web.notSaved(inputs.problem),
    canUndo: inputs.canUndo ?? false,
    use: settings.use,
    from: settings.from,
    customStarted: settings.customStarted,
    rows: settings.rows,
    // What a row removed or a module dropped names its row by: the page says which row it drew.
    rowKeys: settings.rows.map(rowKey),
    hide: settings.hide,
    styles: settings.styles,
    unreadable: unreadableNow(inputs),
    fill: settings.fill,
    join: settings.join ?? DEFAULT_JOIN,
    ends: endsWith(settings.ends),
    fillColor: fillColorOf(settings.fillColor),
    palette: settings.palette,
    effects: settings.effects,
    rowGap: settings.rowGap,
    padding: settings.padding,
    // Which of these settings change the footer the page shows now: mostly they do on blocks only.
    changes: {
      padding: changes(shown, PADDINGS.map((padding) => ({ padding }))),
      ends: changes(shown, ENDS.map((end) => ({ ends: { outer: end, inner: end } }))),
    },
    roomForRow: roomForRow(settings),
    others: OTHERS,
    // A built-in module's values for a format and the settings only it has.
    modules: ids.map((id) => {
      const module = MODULES.get(id);
      // Each value with what it shows now, so its name is not all the page has to go by.
      const values = module && Object.entries(module.values).map(([name, value]) => ({ name, label: inputs.words.web.valueNames[id]?.[name] ?? name, now: (value(filled, inputs.words, settings.styles[id] ?? {}) ?? []).map((piece) => piece.offTrack ?? piece.text).join("") }));
      return { id, group: groupOf(id), help: helpOf(inputs.words, id), ...(module ? { values, options: module.options ?? [], stateEffects: module.stateEffects ?? [] } : {}) };
    }),
    chips: chipsOf(still, ids.filter((id) => id !== OTHERS)),
    swatches: paletteSwatches(still, PALETTE_NAMES),
    samples: samplesOf({ ...still, snapshot: STILL_SAMPLE }, PALETTE_NAMES),
    // Each set's sample stands on that set's own background, as the terminal's would.
    palettes: Object.fromEntries(PALETTE_NAMES.map((name) => [name, { moods: PALETTE_MOODS[name], source: sourceOf(name), ground: surroundOf(inputs.theme, { ...settings, palette: name }).ground }])),
    choices: {
      presets: PRESET_NAMES, fills: FILLS, blockFills: BLOCK_FILLS, joins: { separate: SEPARATE_JOINS, connected: CONNECTED_JOINS }, ends: ENDS, endSides: END_SIDES, fillColors: FILL_COLORS, sliders: SLIDERS, palettes: PALETTE_NAMES, switches: EFFECT_NAMES, colors: COLORS, tones: COLOR_TONES, piColors: PI_COLORS, effects: EFFECT_CHOICES,
      pageThemes: PAGE_THEME_CHOICES, paddings: PADDINGS, levels: THINKING_LEVELS, formatMost: FORMAT_MOST, groups: GROUPS, moods: MOODS,
    },
  };
}

/**
 * The footer alone, for each frame of a moving effect: from the sample only while `sampleData` is on. Each frame says
 * which modules are sample at its own moment: the state comes less often, and a text just set would stay faded.
 */
export const frameNow = (inputs: Inputs): Frame & { readonly sampled: readonly string[] } => ({ ...frameOf(drawingOf(inputs, inputs.at, inputs.settings.sampleData)), sampled: sampledOf(inputs) });

/** Drawn in place of a module that shows nothing now (a command that said nothing, a format with no value), for its colors: always there, and gray by itself. */
const STAND_IN = "time";

/** One module in each fill, in each text color and each effect, and its color under each fill, as the choices show them. */
export function variantsNow(inputs: Inputs, id: string) {
  const own = inputs.settings.styles[id] ?? {};
  const drawing = drawingOf(inputs, 0);
  // Each color, then its tones, as the choices show them.
  const colors = [undefined, ...COLORS, ...COLORS.flatMap((color) => COLOR_TONES.map((tone) => `${color}-${tone}` as const)), ...PI_COLORS];
  const effects = [undefined, ...EFFECT_CHOICES];
  // Each choice drawn with the module's other choices as they are: only the one being chosen changes.
  const { color: _color, effect: _effect, text: _text, ...rest } = own;
  const byEffect = variantsOf(drawing, id, effects.map((effect) => ({ ...rest, ...(own.color ? { color: own.color } : {}), ...(own.text ? { text: own.text } : {}), ...(effect ? { effect } : {}) })));
  const byText = variantsOf(drawing, id, colors.map((text) => ({ ...rest, ...(own.color ? { color: own.color } : {}), ...(own.effect ? { effect: own.effect } : {}), ...(text ? { text } : {}) })));
  // A block is its own key: the others stay as they are.
  const { block: _block, ...unblocked } = own;
  const blocks = [undefined, ...FILLS];
  const byBlock = variantsOf(drawing, id, blocks.map((block) => ({ ...unblocked, ...(block ? { block } : {}) })));
  // A color is a block's: it is drawn under each fill that is one, the footer's too while it gives blocks.
  // Not in the module's effect: a rainbow covers every color. Its format can leave no letters to see a color by: then the usual one does.
  const { color: _own, ...formatted } = { ...unblocked, effect: "none" as const };
  const { format: _format, ...plain } = formatted;
  const uncolored = [formatted, plain].find((style) => lettersOf(variantsOf(drawing, id, [{ ...style, block: "solid" }])[0]!, id));
  const seen = uncolored ? id : STAND_IN;
  const byColor = (block: Fill | undefined) => {
    const drawn = variantsOf(drawing, seen, colors.map((color) => ({ ...(uncolored ?? plain), ...(block ? { block } : {}), ...(color ? { color } : {}) })));
    return Object.fromEntries(colors.map((color, at) => [color ?? "default", swatchOf(drawn[at]!, seen)]));
  };
  const footerHasBlocks = blockOf(inputs.settings.join, inputs.settings.fill) !== "none";
  return {
    fillColors: Object.fromEntries([...(footerHasBlocks ? [undefined] : []), ...BLOCK_FILLS].map((block) => [block ?? "default", byColor(block)])),
    effects: Object.fromEntries(effects.map((effect, at) => [effect ?? "default", byEffect[at]])),
    texts: Object.fromEntries(colors.map((text, at) => [text ?? "default", byText[at]])),
    blocks: Object.fromEntries(blocks.map((block, at) => [block ?? "default", byBlock[at]])),
  };
}
