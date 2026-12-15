/**
 * The browser page's own colors around the footer: never the footer's, never the terminal's. `auto` is the page as Pi's
 * theme is, light or dark; each other one is fixed. The page moves a text color toward black or white only as
 * far as it must to read (`page.js`'s `paletteOf`), so a theme says the colors it wants, not the ones that pass.
 */
export interface PageTheme {
  readonly dark: boolean;
  readonly chrome: string;
  readonly "chrome-top": string;
  readonly card: string;
  readonly hover: string;
  readonly line: string;
  readonly shade: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
  readonly danger: string;
}

export const PAGE_THEMES = {
  candy: { dark: false, chrome: "#eaf4ff", "chrome-top": "#fffdf7", card: "#ffffff", hover: "#ede9fe", line: "#1e2433", shade: "#d8ccfb", text: "#1e2433", muted: "#56607a", accent: "#7c3aed", danger: "#fb7185" },
  mint: { dark: false, chrome: "#e3f8f1", "chrome-top": "#fbfffd", card: "#ffffff", hover: "#d3f5ea", line: "#12332d", shade: "#b4eadb", text: "#12332d", muted: "#4a6b64", accent: "#0f766e", danger: "#fb7185" },
  peach: { dark: false, chrome: "#ffeee5", "chrome-top": "#fffaf5", card: "#ffffff", hover: "#ffe2d3", line: "#3a2218", shade: "#ffd0ba", text: "#3a2218", muted: "#7a5a4c", accent: "#c2410c", danger: "#fb7185" },
  sky: { dark: false, chrome: "#e2f1ff", "chrome-top": "#f7fbff", card: "#ffffff", hover: "#d6ebff", line: "#10263f", shade: "#bcdafa", text: "#10263f", muted: "#4b6380", accent: "#0369a1", danger: "#fb7185" },
  rose: { dark: false, chrome: "#fde9f1", "chrome-top": "#fff8fb", card: "#ffffff", hover: "#fbdbe8", line: "#3b1a2a", shade: "#f6c4d8", text: "#3b1a2a", muted: "#7d5568", accent: "#be185d", danger: "#f97316" },
  night: { dark: true, chrome: "#1d2236", "chrome-top": "#262c48", card: "#2f3754", hover: "#3c4668", line: "#0c101c", shade: "#141827", text: "#f4f6fc", muted: "#b9c2dc", accent: "#a78bfa", danger: "#fb7185" },
  grape: { dark: true, chrome: "#1f1633", "chrome-top": "#2a1f45", card: "#352857", hover: "#44336d", line: "#0d0918", shade: "#140e22", text: "#f6f2ff", muted: "#c4b8e0", accent: "#c084fc", danger: "#fb7185" },
  forest: { dark: true, chrome: "#142420", "chrome-top": "#1c312b", card: "#243d36", hover: "#2f4d44", line: "#08110f", shade: "#0e1a17", text: "#effaf6", muted: "#b3cfc6", accent: "#34d399", danger: "#fb7185" },
  ocean: { dark: true, chrome: "#0f1e2e", "chrome-top": "#16293d", card: "#1e344c", hover: "#28425e", line: "#060d16", shade: "#0b1622", text: "#f0f7ff", muted: "#b0c4da", accent: "#38bdf8", danger: "#fb7185" },
  ember: { dark: true, chrome: "#251a17", "chrome-top": "#322320", card: "#3d2b27", hover: "#4d3631", line: "#100a09", shade: "#1a1210", text: "#fff5f0", muted: "#d8bfb4", accent: "#fb923c", danger: "#fb7185" },
} as const satisfies Record<string, PageTheme>;

export type PageThemeName = keyof typeof PAGE_THEMES;
export type PageThemeChoice = "auto" | PageThemeName;
/** In the order the page shows them: Auto, then the light ones, then the dark ones. */
export const PAGE_THEME_CHOICES: readonly PageThemeChoice[] = ["auto", ...(Object.keys(PAGE_THEMES) as PageThemeName[])];
/** What `auto` is in a light and a dark Pi theme. */
export const AUTO_THEMES = { light: "candy", dark: "night" } as const satisfies Record<"light" | "dark", PageThemeName>;
