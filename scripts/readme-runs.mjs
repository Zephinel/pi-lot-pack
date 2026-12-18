// The lines of a terminal picture as runs, for the README's pictures (`readme-images.mjs`): each run a piece of text in
// one style, with its columns and its characters as Pi counts them, in the form the Super Footer settings page draws
// (`web/render.ts`), so the pictures are drawn by the page's own `cells.js`.
import { clustersOf } from "../extensions/super-footer/web/render.ts";
import { visibleWidth } from "@earendil-works/pi-tui";

// A light terminal, as Pi's light theme expects: white, the theme's text color, and a light 16-color palette.
export const BACKGROUND = "#ffffff";
export const FOREGROUND = "#3b3f41";
const PALETTE_16 = ["#383a42", "#e45649", "#50a14f", "#c18401", "#4078f2", "#a626a4", "#0184bc", "#a0a1a7", "#696c77", "#ca1243", "#3f953a", "#986801", "#2f62d6", "#8b1f8a", "#0997b3", "#fafafa"];

const hex = (r, g, b) => `#${[r, g, b].map((one) => Math.max(0, Math.min(255, Math.round(one))).toString(16).padStart(2, "0")).join("")}`;

function color256(n) {
  if (n < 16) return PALETTE_16[n];
  if (n < 232) { const v = [0, 95, 135, 175, 215, 255]; n -= 16; return hex(v[Math.floor(n / 36)], v[Math.floor(n / 6) % 6], v[n % 6]); }
  const g = 8 + (n - 232) * 10;
  return hex(g, g, g);
}

/** One line of SGR-colored text as runs; other escapes (links, cursor marks, the footer's own marks) are dropped. */
export function runsOfLine(line) {
  let style = {};
  const runs = [];
  const parts = line.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_[^\x07]*\x07/g, "").split(/(\x1b\[[0-9;]*m)/);
  for (const part of parts) {
    const sgr = /^\x1b\[([0-9;]*)m$/.exec(part);
    if (!sgr) {
      const text = part.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
      if (text) runs.push({ text, ...Object.fromEntries(Object.entries(style).filter(([, value]) => value !== false && value !== undefined)), w: visibleWidth(text), clusters: clustersOf(text) });
      continue;
    }
    const codes = (sgr[1] || "0").split(";").map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) style = {};
      else if (code === 1) style.bold = true;
      else if (code === 2) style.dim = true;
      else if (code === 3) style.italic = true;
      else if (code === 4) style.underline = true;
      else if (code === 7) [style.fg, style.bg] = [style.bg ?? BACKGROUND, style.fg ?? FOREGROUND];
      else if (code === 22) { style.bold = false; style.dim = false; }
      else if (code === 23) style.italic = false;
      else if (code === 24) style.underline = false;
      else if (code === 39) delete style.fg;
      else if (code === 49) delete style.bg;
      else if (code >= 30 && code <= 37) style.fg = PALETTE_16[code - 30];
      else if (code >= 90 && code <= 97) style.fg = PALETTE_16[code - 82];
      else if (code >= 40 && code <= 47) style.bg = PALETTE_16[code - 40];
      else if (code >= 100 && code <= 107) style.bg = PALETTE_16[code - 92];
      else if (code === 38 || code === 48) {
        const key = code === 38 ? "fg" : "bg";
        if (codes[i + 1] === 2) { style[key] = hex(codes[i + 2], codes[i + 3], codes[i + 4]); i += 4; }
        else if (codes[i + 1] === 5) { style[key] = color256(codes[i + 2]); i += 2; }
      }
    }
  }
  return runs;
}
