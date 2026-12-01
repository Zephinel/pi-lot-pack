/**
 * Contrast between two colors, as WCAG 2 measures it, and a text color moved just far enough toward black or white to
 * be read on its background (every text at least 4.5:1). Pure, on 0 to 255 channels.
 */
export interface Rgb { readonly r: number; readonly g: number; readonly b: number }

const channel = (value: number) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const luminance = ({ r, g, b }: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export const contrast = (a: Rgb, b: Rgb): number => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

/** The level the footer keeps: WCAG AA for normal text. */
export const READABLE = 4.5;
/** While an effect moves, for a moment: WCAG AA for large text. */
export const MOVING_LEAST = 3;

/** Mixed, and rounded to whole channels as the terminal gets them, so what is checked is what is drawn. */
const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: Math.round(a.r + (b.r - a.r) * t), g: Math.round(a.g + (b.g - a.g) * t), b: Math.round(a.b + (b.b - a.b) * t) });
const whole = ({ r, g, b }: Rgb): Rgb => ({ r: Math.round(r), g: Math.round(g), b: Math.round(b) });
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/** `text` as it is when it reads on `ground`; otherwise mixed toward black or white, the side with more room, until it does. */
export function readable(text: Rgb, ground: Rgb, least: number = READABLE, shown: (color: Rgb) => Rgb = (color) => color): Rgb {
  text = whole(text);
  ground = whole(ground);
  // Measured as the terminal draws the text: in 256 colors, the nearest of them.
  const reads = (color: Rgb) => contrast(shown(color), ground) >= least;
  if (reads(text)) return text;
  const towards = contrast(BLACK, ground) >= contrast(WHITE, ground) ? BLACK : WHITE;
  for (let step = 1; step <= 20; step += 1) {
    const moved = mix(text, towards, step / 20);
    if (reads(moved)) return moved;
  }
  return towards;
}

/** Black or white, whichever reads better on `ground`. */
export const onFill = (ground: Rgb): Rgb => (contrast(BLACK, ground) >= contrast(WHITE, ground) ? BLACK : WHITE);

/** A color in OKLCH: lightness 0 to 1, chroma, hue in degrees (Björn Ottosson's OKLab). */
export function toOklch({ r, g, b }: Rgb): { l: number; c: number; h: number } {
  const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, Bb), h: ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360 };
}

/** How far apart two colors look, as a distance in OKLab. */
export function distance(a: Rgb, b: Rgb): number {
  const lab = (rgb: Rgb) => { const { l, c, h } = toOklch(rgb); return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]; };
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(x[0]! - y[0]!, x[1]! - y[1]!, x[2]! - y[2]!);
}

/** Two pills side by side are told apart from this distance on (checked by eye on the rendered footers). */
export const APART = 0.09;

/**
 * How far a pill stands from the background: more than between two pills, because the background measured is the
 * scheme's and the terminal's own can be a little off it, which Pi does not tell extensions.
 */
export const CLEAR = 0.12;

/**
 * OKLCH to sRGB, keeping the hue and lightness and lowering chroma until the color fits, as the color bench the user
 * tuned on does: what the footer draws is what the user chose.
 */
export function fromOklch(lightness: number, chroma: number, hue: number): Rgb {
  const linear = (c: number) => {
    const a = c * Math.cos((hue * Math.PI) / 180);
    const b = c * Math.sin((hue * Math.PI) / 180);
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  };
  let c = chroma;
  let rgb = linear(c);
  while (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) {
    c -= 0.002;
    rgb = linear(c);
  }
  const encode = (v: number) => { const x = Math.max(0, Math.min(1, v)); return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)); };
  return { r: encode(rgb[0]!), g: encode(rgb[1]!), b: encode(rgb[2]!) };
}
