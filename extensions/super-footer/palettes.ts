/**
 * Color sets for the footer only. Two kinds:
 *
 * - Super Footer's own, made by a rule (`RULES`): each color role has a hue, and how strong and how light it is beside
 *   the others; the lightness of a block for a dark and a light terminal is `view.ts`'s. `studio`, the default, is the
 *   user's own, tuned by eye on a bench of samples; `mist` is the quiet one; `pi` is studio with the hues of Pi's
 *   theme where it has them; `neon` is strong, `ember` warm, `graphite` gray with one accent, `phosphor` one hue.
 * - Published terminal color schemes (`SCHEMES`): background, foreground and sixteen ANSI colors, in a dark and a light
 *   variant, each under its own licence, named above it. They are as their source has them, except four colors of
 *   `solarized`. Most come from, and have the values of, the iTerm2-Color-Schemes collection (https://github.com/mbadolato/iTerm2-Color-Schemes, MIT; the licence from its
 *   licenses.yml); `dracula`, `solarized` and `kanagawa` from their authors, where the collection names no licence this
 *   package can take.
 *
 * The variant for Pi's theme, dark or light, is used either way.
 */
export type PaletteName = RuleName | "catppuccin" | "tokyo-night" | "github" | "one-half" | "gruvbox" | "rose-pine" | "nord" | "dracula" | "solarized" | "kanagawa";

/** What a color says. A module has one role; a part of it that is a state (success, warning, error) keeps that state. */
/**
 * `spectrum:<role>`: a pill with a rainbow on it. A tint stays the color of its own role; a full block is deep in every
 * palette, so the rainbow letters keep their colors.
 */
/** A hex color the user picked for a module: drawn as that color, its letters made readable on it. */
/** `pi:<name>`: a color of Pi's theme the user picked, drawn as a hex one is, and changing with Pi's theme. */
/** `<color>-deep`, `<color>-light`: a tone of one of the nine, so it follows the color set as the color does. */
/** `shared`: the one color every block is in (`fill-color.ts`). */
export type Role = MeaningRole | Paint | "neutral" | Spectrum | "shared" | Hex | PiRole | Toned;
export type Spectrum = `spectrum:${string}`;
export const isSpectrum = (role: unknown): role is Spectrum => typeof role === "string" && role.startsWith("spectrum:");
/** The role a rainbow is drawn over. */
export const underSpectrum = (role: Spectrum): Role => role.slice("spectrum:".length) as Role;
/** What a module's color says by default. */
export type MeaningRole = "path" | "vcs" | "info" | "model" | "money" | "cache" | "ok" | "warn" | "bad";

/**
 * The colors a user can give one module: the module's color, drawn as its role's is, so its
 * letters stay readable; gray is the neutral pill.
 */
export const COLORS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "gray"] as const;
export type ColorName = (typeof COLORS)[number];
export type Paint = Exclude<ColorName, "gray">;
export const COLOR_TONES = ["deep", "light"] as const;
export type ToneName = (typeof COLOR_TONES)[number];
export type Toned = `${ColorName}-${ToneName}`;
const TONED: ReadonlyMap<unknown, readonly [ColorName, ToneName]> = new Map(COLORS.flatMap((color) => COLOR_TONES.map((tone) => [`${color}-${tone}`, [color, tone]] as const)));
/** The color and the tone of a toned one. */
export const tonedOf = (value: Toned): readonly [ColorName, ToneName] => TONED.get(value)!;
export const isToned = (value: unknown): value is Toned => TONED.has(value);
/** A color as `#rrggbb` (any color, from the browser's color picker). */
export type Hex = `#${string}`;
export const isHex = (value: unknown): value is Hex => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
/** Colors of Pi's theme by name: they follow Pi's theme when it changes. */
export const PI_COLORS = ["accent", "success", "warning", "error", "muted", "dim", "text"] as const;
export type PiColor = (typeof PI_COLORS)[number];
export type PiRole = `pi:${PiColor}`;
export const isPiRole = (role: unknown): role is PiRole => typeof role === "string" && role.startsWith("pi:") && (PI_COLORS as readonly string[]).includes(role.slice(3));
/** A module's own color: one of the nine or a tone of it, a color of Pi's theme, or any color. */
export type ModuleColor = ColorName | Toned | PiColor | Hex;
export const isModuleColor = (value: unknown): value is ModuleColor =>
  isHex(value) || isToned(value) || (COLORS as readonly unknown[]).includes(value) || (PI_COLORS as readonly unknown[]).includes(value);
export const colorRole = (color: ModuleColor): Role =>
  isHex(color) ? (color.toLowerCase() as Hex) : isToned(color) ? color : (PI_COLORS as readonly string[]).includes(color) ? `pi:${color as PiColor}` : color === "gray" ? "neutral" : (color as Paint);
/** Each color's OKLCH hue, for the palettes made by a rule. */
export const PAINT_HUES: Readonly<Record<Paint, number>> = { red: 25, orange: 55, yellow: 90, green: 145, cyan: 200, blue: 255, purple: 300, pink: 350 };
/**
 * A color no ANSI slot has: a published scheme draws it halfway between the two slots beside it on the color wheel, so
 * it stands apart from both as far as they allow (pink as purple turned to a hue was purple itself
 * where the scheme's purple is magenta).
 */
export const BETWEEN: Readonly<Partial<Record<Paint, readonly [Paint, Paint]>>> = { orange: ["red", "yellow"], pink: ["red", "purple"] };

export interface Scheme {
  readonly background: string; readonly foreground: string;
  readonly black: string; readonly red: string; readonly green: string; readonly yellow: string;
  readonly blue: string; readonly purple: string; readonly cyan: string; readonly white: string;
  readonly brightBlack: string; readonly brightRed: string; readonly brightGreen: string; readonly brightYellow: string;
  readonly brightBlue: string; readonly brightPurple: string; readonly brightCyan: string; readonly brightWhite: string;
}

export const SCHEMES: Readonly<Record<Exclude<PaletteName, RuleName>, { readonly dark: Scheme; readonly light: Scheme }>> = {
  // Catppuccin Mocha and Catppuccin Latte: MIT, https://github.com/catppuccin/palette
  "catppuccin": {
    dark: { background: "#1e1e2e", foreground: "#cdd6f4", black: "#45475a", red: "#f38ba8", green: "#a6e3a1", yellow: "#f9e2af", blue: "#89b4fa", purple: "#f5c2e7", cyan: "#94e2d5", white: "#bac2de", brightBlack: "#585b70", brightRed: "#f7aec2", brightGreen: "#c2ecbf", brightYellow: "#fcd682", brightBlue: "#aeccfc", brightPurple: "#f398da", brightCyan: "#b1eae1", brightWhite: "#a6adc8" },
    light: { background: "#eff1f5", foreground: "#4c4f69", black: "#bcc0cc", red: "#d20f39", green: "#40a02b", yellow: "#df8e1d", blue: "#1e66f5", purple: "#ea76cb", cyan: "#179299", white: "#5c5f77", brightBlack: "#acb0be", brightRed: "#e7103f", brightGreen: "#46b02f", brightYellow: "#e49931", brightBlue: "#3878f6", brightPurple: "#ef95d7", brightCyan: "#19a1a8", brightWhite: "#6c6f85" },
  },
  // TokyoNight Night and TokyoNight Day: Apache-2.0, https://github.com/folke/tokyonight.nvim
  "tokyo-night": {
    dark: { background: "#1a1b26", foreground: "#c0caf5", black: "#15161e", red: "#f7768e", green: "#9ece6a", yellow: "#e0af68", blue: "#7aa2f7", purple: "#bb9af7", cyan: "#7dcfff", white: "#a9b1d6", brightBlack: "#414868", brightRed: "#f7768e", brightGreen: "#9ece6a", brightYellow: "#e0af68", brightBlue: "#7aa2f7", brightPurple: "#bb9af7", brightCyan: "#7dcfff", brightWhite: "#c0caf5" },
    light: { background: "#e1e2e7", foreground: "#3760bf", black: "#e9e9ed", red: "#f52a65", green: "#587539", yellow: "#8c6c3e", blue: "#2e7de9", purple: "#9854f1", cyan: "#007197", white: "#6172b0", brightBlack: "#a1a6c5", brightRed: "#f52a65", brightGreen: "#587539", brightYellow: "#8c6c3e", brightBlue: "#2e7de9", brightPurple: "#9854f1", brightCyan: "#007197", brightWhite: "#3760bf" },
  },
  // GitHub Dark Default and GitHub Light Default: MIT, https://github.com/primer/github-vscode-theme
  "github": {
    dark: { background: "#0d1117", foreground: "#e6edf3", black: "#484f58", red: "#ff7b72", green: "#3fb950", yellow: "#d29922", blue: "#58a6ff", purple: "#bc8cff", cyan: "#39c5cf", white: "#b1bac4", brightBlack: "#6e7681", brightRed: "#ffa198", brightGreen: "#56d364", brightYellow: "#e3b341", brightBlue: "#79c0ff", brightPurple: "#d2a8ff", brightCyan: "#56d4dd", brightWhite: "#ffffff" },
    light: { background: "#ffffff", foreground: "#1f2328", black: "#24292f", red: "#cf222e", green: "#116329", yellow: "#4d2d00", blue: "#0969da", purple: "#8250df", cyan: "#1b7c83", white: "#6e7781", brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#633c01", brightBlue: "#218bff", brightPurple: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f" },
  },
  // One Half Dark and One Half Light: MIT, https://github.com/sonph/onehalf
  "one-half": {
    dark: { background: "#282c34", foreground: "#dcdfe4", black: "#282c34", red: "#e06c75", green: "#98c379", yellow: "#e5c07b", blue: "#61afef", purple: "#c678dd", cyan: "#56b6c2", white: "#dcdfe4", brightBlack: "#5d677a", brightRed: "#e06c75", brightGreen: "#98c379", brightYellow: "#e5c07b", brightBlue: "#61afef", brightPurple: "#c678dd", brightCyan: "#56b6c2", brightWhite: "#dcdfe4" },
    light: { background: "#fafafa", foreground: "#383a42", black: "#383a42", red: "#e45649", green: "#50a14f", yellow: "#c18401", blue: "#0184bc", purple: "#a626a4", cyan: "#0997b3", white: "#bababa", brightBlack: "#4f525e", brightRed: "#e06c75", brightGreen: "#98c379", brightYellow: "#d8b36e", brightBlue: "#61afef", brightPurple: "#c678dd", brightCyan: "#56b6c2", brightWhite: "#ffffff" },
  },
  // Gruvbox Dark and Gruvbox Light: MIT, https://github.com/morhetz/gruvbox
  "gruvbox": {
    dark: { background: "#282828", foreground: "#ebdbb2", black: "#282828", red: "#cc241d", green: "#98971a", yellow: "#d79921", blue: "#458588", purple: "#b16286", cyan: "#689d6a", white: "#a89984", brightBlack: "#928374", brightRed: "#fb4934", brightGreen: "#b8bb26", brightYellow: "#fabd2f", brightBlue: "#83a598", brightPurple: "#d3869b", brightCyan: "#8ec07c", brightWhite: "#ebdbb2" },
    light: { background: "#fbf1c7", foreground: "#3c3836", black: "#fbf1c7", red: "#cc241d", green: "#98971a", yellow: "#d79921", blue: "#458588", purple: "#b16286", cyan: "#689d6a", white: "#7c6f64", brightBlack: "#928374", brightRed: "#9d0006", brightGreen: "#79740e", brightYellow: "#b57614", brightBlue: "#076678", brightPurple: "#8f3f71", brightCyan: "#427b58", brightWhite: "#3c3836" },
  },
  // Rose Pine and Rose Pine Dawn: MIT, https://github.com/rose-pine/build
  "rose-pine": {
    dark: { background: "#191724", foreground: "#e0def4", black: "#26233a", red: "#eb6f92", green: "#31748f", yellow: "#f6c177", blue: "#9ccfd8", purple: "#c4a7e7", cyan: "#ebbcba", white: "#e0def4", brightBlack: "#6e6a86", brightRed: "#eb6f92", brightGreen: "#31748f", brightYellow: "#f6c177", brightBlue: "#9ccfd8", brightPurple: "#c4a7e7", brightCyan: "#ebbcba", brightWhite: "#e0def4" },
    light: { background: "#faf4ed", foreground: "#575279", black: "#f2e9e1", red: "#b4637a", green: "#286983", yellow: "#ea9d34", blue: "#56949f", purple: "#907aa9", cyan: "#d7827e", white: "#575279", brightBlack: "#9893a5", brightRed: "#b4637a", brightGreen: "#286983", brightYellow: "#ea9d34", brightBlue: "#56949f", brightPurple: "#907aa9", brightCyan: "#d7827e", brightWhite: "#575279" },
  },
  // Nord and Nord Light: MIT, https://github.com/nordtheme/iterm2, https://github.com/brorbw/nord-light-iterm2
  "nord": {
    dark: { background: "#2e3440", foreground: "#d8dee9", black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", purple: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0", brightBlack: "#596377", brightRed: "#bf616a", brightGreen: "#a3be8c", brightYellow: "#ebcb8b", brightBlue: "#81a1c1", brightPurple: "#b48ead", brightCyan: "#8fbcbb", brightWhite: "#eceff4" },
    light: { background: "#e5e9f0", foreground: "#414858", black: "#3b4252", red: "#bf616a", green: "#96b17f", yellow: "#c5a565", blue: "#81a1c1", purple: "#b48ead", cyan: "#7bb3c3", white: "#a5abb6", brightBlack: "#4c566a", brightRed: "#bf616a", brightGreen: "#96b17f", brightYellow: "#c5a565", brightBlue: "#81a1c1", brightPurple: "#b48ead", brightCyan: "#82afae", brightWhite: "#eceff4" },
  },
  // Dracula Classic and Alucard Classic: MIT, https://draculatheme.com/spec (its ANSI colors), https://github.com/dracula/dracula-theme
  "dracula": {
    dark: { background: "#282a36", foreground: "#f8f8f2", black: "#21222c", red: "#ff5555", green: "#50fa7b", yellow: "#f1fa8c", blue: "#bd93f9", purple: "#ff79c6", cyan: "#8be9fd", white: "#f8f8f2", brightBlack: "#6272a4", brightRed: "#ff6e6e", brightGreen: "#69ff94", brightYellow: "#ffffa5", brightBlue: "#d6acff", brightPurple: "#ff92df", brightCyan: "#a4ffff", brightWhite: "#ffffff" },
    light: { background: "#fffbeb", foreground: "#1f1f1f", black: "#fffbeb", red: "#cb3a2a", green: "#14710a", yellow: "#846e15", blue: "#644ac9", purple: "#a3144d", cyan: "#036a96", white: "#1f1f1f", brightBlack: "#6c664b", brightRed: "#d74c3d", brightGreen: "#198d0c", brightYellow: "#9e841a", brightBlue: "#7862d0", brightPurple: "#bf185a", brightCyan: "#047fb4", brightWhite: "#2c2b31" },
  },
  // Solarized Dark and Light: MIT, Copyright (c) 2011 Ethan Schoonover, https://github.com/altercation/solarized, as its
  // xresources (the light one with the base colors turned round). Its bright green, yellow, blue and cyan are its text
  // grays, which say no color: those four are the accents again.
  "solarized": {
    dark: { background: "#002b36", foreground: "#839496", black: "#073642", red: "#dc322f", green: "#859900", yellow: "#b58900", blue: "#268bd2", purple: "#d33682", cyan: "#2aa198", white: "#eee8d5", brightBlack: "#002b36", brightRed: "#cb4b16", brightGreen: "#859900", brightYellow: "#b58900", brightBlue: "#268bd2", brightPurple: "#6c71c4", brightCyan: "#2aa198", brightWhite: "#fdf6e3" },
    light: { background: "#fdf6e3", foreground: "#657b83", black: "#eee8d5", red: "#dc322f", green: "#859900", yellow: "#b58900", blue: "#268bd2", purple: "#d33682", cyan: "#2aa198", white: "#073642", brightBlack: "#fdf6e3", brightRed: "#cb4b16", brightGreen: "#859900", brightYellow: "#b58900", brightBlue: "#268bd2", brightPurple: "#6c71c4", brightCyan: "#2aa198", brightWhite: "#002b36" },
  },
  // Kanagawa Wave and Kanagawa Lotus: MIT, https://github.com/rebelot/kanagawa.nvim (extras/ghostty)
  "kanagawa": {
    dark: { background: "#1f1f28", foreground: "#dcd7ba", black: "#16161d", red: "#c34043", green: "#76946a", yellow: "#c0a36e", blue: "#7e9cd8", purple: "#957fb8", cyan: "#6a9589", white: "#c8c093", brightBlack: "#727169", brightRed: "#e82424", brightGreen: "#98bb6c", brightYellow: "#e6c384", brightBlue: "#7fb4ca", brightPurple: "#938aa9", brightCyan: "#7aa89f", brightWhite: "#dcd7ba" },
    light: { background: "#f2ecbc", foreground: "#545464", black: "#1f1f28", red: "#c84053", green: "#6f894e", yellow: "#77713f", blue: "#4d699b", purple: "#b35b79", cyan: "#597b75", white: "#545464", brightBlack: "#8a8980", brightRed: "#d7474b", brightGreen: "#6e915f", brightYellow: "#836f4a", brightBlue: "#6693bf", brightPurple: "#624c83", brightCyan: "#5e857a", brightWhite: "#43436c" },
  },
};

export interface Rule {
  /** Neutral pills: a little of one hue instead of a plain gray. */
  readonly neutralHue: number;
  /** How strong the colors are, 1 for full: a quiet palette has less. */
  readonly vivid: number;
  /** The hue of each colored role; `path` is the directory's own. */
  readonly hues: Readonly<Record<MeaningRole, number>>;
  /** A role's strength beside the others, 1 when not given: none makes it gray. The user's own colors keep theirs. */
  readonly strength?: Readonly<Partial<Record<MeaningRole, number>>>;
  /** How much lighter or darker a role's full block is than the others: tells roles of one hue apart. */
  readonly lift?: Readonly<Partial<Record<MeaningRole, number>>>;
}

export type RuleName = "studio" | "mist" | "pi" | "neon" | "ember" | "graphite" | "phosphor";

export const RULES: Readonly<Record<RuleName, Rule>> = {
  // The user's, from the color bench, as given; three hues moved since: cost to
  // orange and activity to lavender, off the directory's and the warning's, and the cache to sky blue, which a pale fill
  // keeps as quiet as the others (cyan stayed bright there).
  studio: {
    neutralHue: 150,
    vivid: 1,
    hues: { path: 115, vcs: 150, info: 290, model: 340, money: 55, cache: 230, ok: 150, warn: 85, bad: 25 },
  },
  // Quiet: less chroma, hues spread around the wheel; red only for errors.
  mist: {
    neutralHue: 150,
    vivid: 0.6,
    hues: { path: 230, vcs: 255, info: 205, model: 340, money: 55, cache: 180, ok: 150, warn: 85, bad: 25 },
  },
  // Studio; the hues of version control and the states come from Pi's theme when the footer is drawn.
  pi: {
    neutralHue: 150,
    vivid: 1,
    hues: { path: 115, vcs: 150, info: 290, model: 340, money: 55, cache: 230, ok: 150, warn: 85, bad: 25 },
  },
  // Signs at night: strong, the hues far apart.
  neon: {
    neutralHue: 285,
    vivid: 1.45,
    hues: { path: 205, vcs: 328, info: 135, model: 300, money: 65, cache: 262, ok: 152, warn: 95, bad: 18 },
  },
  // Coals and sand: reds, oranges and yellows, the states a green and a red at their ends.
  ember: {
    neutralHue: 60,
    vivid: 0.85,
    hues: { path: 70, vcs: 42, info: 90, model: 55, money: 100, cache: 110, ok: 125, warn: 82, bad: 25 },
    lift: { vcs: -0.08, model: -0.03, cache: -0.06 },
  },
  // Gray, with one accent for the model; a warning and an error keep their colors.
  graphite: {
    neutralHue: 260,
    vivid: 0.95,
    hues: { path: 260, vcs: 260, info: 260, model: 45, money: 260, cache: 260, ok: 260, warn: 80, bad: 25 },
    strength: { path: 0.03, vcs: 0.03, info: 0.03, money: 0.03, cache: 0.03, ok: 0.03 },
    lift: { path: 0.1, vcs: 0.03, money: 0.06, cache: -0.04, ok: -0.07, info: -0.02 },
  },
  // The one hue of an old screen, in steps of light; a warning and an error keep their colors.
  phosphor: {
    neutralHue: 150,
    vivid: 1,
    hues: { path: 150, vcs: 150, info: 150, model: 150, money: 150, cache: 150, ok: 150, warn: 105, bad: 25 },
    strength: { cache: 0.6, model: 0.75 },
    lift: { path: 0.04, vcs: -0.06, info: -0.02, model: 0.1, money: 0, cache: -0.1, ok: -0.03 },
  },
};

export const isRule = (name: PaletteName): name is RuleName => Object.hasOwn(RULES, name);

/**
 * The ANSI color of each role, and the one used when two pills of that color stand side by side, so that a powerline
 * arrow between them is a change of color too.
 */
export const SLOTS: Readonly<Record<Exclude<Role, Spectrum | "shared" | Hex | PiRole | Toned>, readonly [keyof Scheme, keyof Scheme]>> = {
  path: ["brightBlack", "black"], neutral: ["black", "brightBlack"], vcs: ["blue", "brightBlue"], info: ["cyan", "brightCyan"],
  model: ["purple", "brightPurple"], money: ["yellow", "brightYellow"], cache: ["brightCyan", "cyan"],
  ok: ["green", "brightGreen"], warn: ["yellow", "brightYellow"], bad: ["red", "brightRed"],
  red: ["red", "brightRed"], orange: ["red", "brightRed"], yellow: ["yellow", "brightYellow"], green: ["green", "brightGreen"],
  cyan: ["cyan", "brightCyan"], blue: ["blue", "brightBlue"], purple: ["purple", "brightPurple"], pink: ["purple", "brightPurple"],
};

export const PALETTE_NAMES: readonly PaletteName[] = ["studio", "mist", "catppuccin", "tokyo-night", "github", "one-half", "gruvbox", "rose-pine", "nord", "dracula", "solarized", "kanagawa", "neon", "ember", "graphite", "phosphor", "pi"];

/** What a color set looks like, for the browser page to sort them by (by its moods). */
export const MOODS = ["vivid", "pastel", "warm", "monochrome"] as const;
export type Mood = (typeof MOODS)[number];
/** Each set's moods: Pi's theme can be any of them. */
export const PALETTE_MOODS: Readonly<Record<PaletteName, readonly Mood[]>> = {
  studio: ["vivid"], neon: ["vivid"], dracula: ["vivid"], "one-half": ["vivid"], github: ["vivid"],
  mist: ["pastel"], catppuccin: ["pastel"], "rose-pine": ["pastel"], nord: ["pastel"], kanagawa: ["pastel"], "tokyo-night": ["pastel"],
  ember: ["warm"], gruvbox: ["warm"], solarized: ["warm"],
  graphite: ["monochrome"], phosphor: ["monochrome"],
  pi: MOODS,
};
/** Where a set comes from: made by a rule here, a published terminal scheme, or Pi's theme. */
export const sourceOf = (name: PaletteName): "own" | "scheme" | "theme" => (name === "pi" ? "theme" : isRule(name) ? "own" : "scheme");

/** Each module's role, by id: the color of its pill. Not listed: neutral. */
export const ROLES: Readonly<Record<string, Role>> = {
  cwd: "path", "git.branch": "vcs", "git.status": "vcs", "git.lines": "vcs", "git.state": "warn", "git.worktree": "vcs", pr: "vcs",
  activity: "info", elapsed: "info", speed: "info", model: "model", thinking: "model", provider: "model", subscription: "model",
  context: "ok", "context.bar": "ok", "context.left": "ok", cost: "money", "cost.rate": "money", cache: "cache", runtime: "info",
};

/**
 * The role a text or a fill is drawn in: a state (success, warning, error) keeps its own color inside any pill; any
 * other tone, the accent too, takes its module's role (a running tool is written in the accent and is the running
 * color, not the branch's). One place decides it, for the layout that pairs shades and for the drawing.
 */
export function roleOf(tone: import("./modules/types.ts").Tone, role: Role | undefined): Role {
  const state: Partial<Record<string, Role>> = { success: "ok", warning: "warn", error: "bad" };
  return state[tone] ?? role ?? "neutral";
}
