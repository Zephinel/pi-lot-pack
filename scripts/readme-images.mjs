#!/usr/bin/env node
// The pictures in the READMEs, drawn by the extensions' real views with sample data, in Pi's own dark theme, then
// shot by a headless Chrome. A maintainer's tool, not part of `npm run check`: run it after a change to what a picture
// shows, and look at the pictures before committing them.
//
// The footer's pictures move: each frame is drawn by the footer's own view at its own moment (one frame every 80 ms, as
// in the terminal), shot, and put together as an animated WebP. A clip starts where its last frame leads back to its
// first, so it loops without a jump. The browser settings page is recorded while a script works it with the mouse.
//
//   node scripts/readme-images.mjs [--only <name,...>] [--text]
//
// --text prints the drawn lines instead of shooting them (the first frame of a clip). Needs Google Chrome, img2webp
// (libwebp), and the Maple Mono NF font (https://github.com/subframe7536/maple-font) for the footer's Nerd Font
// characters. Each picture is drawn in a process of its own, with a home folder of its own.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const THEMES = join(root, "node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Each picture: where it goes, its caption in the window's title, and how it is drawn. */
const PICTURES = {
  "permissions-question": { file: "extensions/permissions/images/question.png", title: "Pi wants to run a command", draw: drawQuestion },
  "permissions-page": { file: "extensions/permissions/images/main-page.png", title: "/permissions", draw: drawPermissionsPage },
  "super-footer-presets": { file: "extensions/super-footer/images/presets.webp", title: "Super Footer: the four presets, while Pi works", draw: drawPresets },
  // Its first frame is also the picture of the super-footer package in Pi's package gallery, which shows a still.
  "super-footer-looks": { file: "extensions/super-footer/images/looks.webp", title: "Super Footer: plain, bracket, pills, arrows", draw: drawLooks, still: "extensions/super-footer/images/gallery.png" },
  "super-footer-effects": { file: "extensions/super-footer/images/effects.webp", title: "Super Footer: flow, shimmer, breath", draw: drawEffects },
  "super-footer-web": { file: "extensions/super-footer/images/web.webp", page: servePage, play: playPage },
  "notifier-page": { file: "extensions/notifier/images/settings.png", title: "/notifier", draw: drawNotifierPage },
};

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(condition, what) {
  for (let i = 0; i < 500; i++) { if (condition()) return; await wait(10); }
  throw new Error(`not drawn: ${what}`);
}

// --- Drawing, in the child process ----------------------------------------------------------------------------------

/** A permission question for a push, as Pi shows it in the terminal. */
async function drawQuestion() {
  const { pi, terminal } = await permissionsPi();
  pi.say("publish the release");
  pi.bash("git push origin main --tags");
  await until(() => terminal.shown().join("").includes("Allow once"), "the question");
  return { groups: [{ lines: terminal.shown() }], width: 86 };
}

/** The main page of /permissions, with a few rules saved. */
async function drawPermissionsPage() {
  const { pi, terminal } = await permissionsPi();
  for (const [prefix, decision] of [[["npm", "test"], "allow"], [["git", "push"], "ask"], [["rm", "-rf"], "deny"]]) {
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "command", prefix, decision } });
  }
  pi.command("");
  await until(() => terminal.shown().length > 5, "the page");
  await wait(100);
  return { groups: [{ lines: terminal.shown() }], width: 86 };
}

async function permissionsPi() {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme("dark"); } catch { /* already */ }
  const { machine, startPi, trusting } = await import("../test/permissions/support/fake-pi.mjs");
  const { piScreen } = await import("../test/permissions/support/pi-screen.mjs");
  const { mkdir, writeFile } = await import("node:fs/promises");
  const box = await machine();
  // The project as a reader's would be: under the home folder, so that it is shown as ~/dev/app.
  box.project = join(box.home, "dev", "app");
  for (const folder of [".git", "src"]) await mkdir(join(box.project, folder), { recursive: true });
  await writeFile(join(box.project, "README.md"), "x");
  await trusting(box);
  const pi = await startPi(box, { mode: "tui", cwd: box.project });
  const terminal = piScreen({ rows: 34, width: 86 });
  pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  return { pi, terminal };
}

/** The footer's four presets, under a session at work, with the rows above the input box; each moves as it does. */
async function drawPresets() {
  const { clip, settingsOf, PRESET_NAMES } = await footer();
  return clip(PRESET_NAMES.map((name) => ({ label: name, settings: settingsOf({ use: name }) })), 75);
}

/** The two looks and plain with pills and with arrows (arrow joins and arrow ends), on the balanced preset's rows, with every effect on. */
async function drawLooks() {
  const { clip, settingsOf, ALL } = await footer();
  const looks = [["plain", { skin: "plain" }], ["bracket", { skin: "bracket" }], ["plain, pills", { skin: "plain", join: { plain: "apart" } }], ["plain, arrows", { skin: "plain", join: { plain: "arrow" }, ends: "arrow" }]];
  return clip(looks.map(([label, look]) => ({ label, settings: settingsOf({ use: "balanced", ...look, effects: ALL }), last: 3 })), 75);
}

/** Each moving effect by what Pi does, on the dashboard preset: twelve seconds, so the breath's 2.4 s come round too. */
async function drawEffects() {
  const { clip, settingsOf } = await footer();
  const settings = settingsOf({ use: "dashboard" });
  return clip([
    { label: "a tool running, or Pi writing: a light passes over it; the thinking level flows", settings, snapshot: { activity: { tools: [["bash", 2]] } } },
    { label: "waiting for the model: it breathes", settings, snapshot: { activity: { phase: "waiting", tools: [] } } },
    { label: "compacting: so does the context", settings, snapshot: { activity: { phase: "compacting", tools: [] } } },
  ], 150);
}

async function footer() {
  const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
  const theme = loadThemeFromPath(join(THEMES, "dark.json"), "truecolor");
  const { SAMPLE } = await import("../extensions/super-footer/preview.ts");
  const { compose } = await import("../extensions/super-footer/compose.ts");
  const { createFooterView, FRAME } = await import("../extensions/super-footer/view.ts");
  const { truncateToWidth } = await import("@earendil-works/pi-tui");
  const { DEFAULTS } = await import("../extensions/super-footer/settings.ts");
  const { PRESETS, PRESET_NAMES } = await import("../extensions/super-footer/presets.ts");
  const { words } = await import("../extensions/super-footer/copy.ts");
  const settingsOf = ({ use, ...over }) => ({ ...DEFAULTS, ...PRESETS[use], use, glyphs: "nerd", ...over });
  const ALL = { rainbow: true, flow: true, shimmer: true, breath: true, border: true };
  const WIDTH = 130;
  let at = 0;
  /** A group drawn as the settings preview draws it (rows above the input box, its line, the rows under it), with
   * views that live from frame to frame: a view reads the clock only once it has drawn something that moves. */
  const viewOf = ({ settings, snapshot = {}, last }) => {
    const composed = compose({ ...SAMPLE, statuses: [], ...snapshot }, settings, words, []);
    const part = (above) => {
      const rows = composed.filter((_, index) => Boolean(settings.rows[index]?.above) === above);
      if (!rows.length) return () => [];
      const view = createFooterView(theme, {
        rows: () => rows,
        fallback: () => "",
        look: () => ({ palette: settings.palette, effects: settings.effects, busy: true, plain: false, rowGap: settings.rowGap }),
      }, undefined, () => at);
      return () => view.render(WIDTH);
    };
    const [above, below] = [part(true), part(false)];
    const input = theme.fg("dim", truncateToWidth(`─ ${words.menu.layout.input} ${"─".repeat(WIDTH)}`, WIDTH, ""));
    return () => { const lines = [...above(), input, ...below()]; return last ? lines.slice(-last) : lines; };
  };
  /** `length` frames of every group at once, from the first moment where the frame after the last is the first again. */
  const clip = (groups, length) => {
    const views = groups.map(viewOf);
    views.forEach((draw) => draw());
    const moments = [];
    for (let frame = 0; frame < length * 3; frame++) { at = frame * FRAME; moments.push(views.map((draw) => draw())); }
    const same = (a, b) => JSON.stringify(moments[a]) === JSON.stringify(moments[b]);
    const start = [...Array(length * 2).keys()].find((from) => same(from, from + length));
    if (start === undefined) throw new Error(`no ${length}-frame loop for ${groups.map((group) => group.label).join(", ")}`);
    const frames = moments.slice(start, start + length).map((lines) => groups.map((group, index) => ({ label: group.label, lines: lines[index] })));
    return { frames, delay: FRAME, width: WIDTH };
  };
  return { clip, settingsOf, ALL, PRESET_NAMES };
}

/** /notifier's settings page. */
async function drawNotifierPage() {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme("dark"); } catch { /* already */ }
  const { piScreen } = await import("../test/permissions/support/pi-screen.mjs");
  const { default: extension } = await import("../extensions/notifier/index.ts");
  let command;
  const bus = new Map();
  // Two extensions this session loaded from packages, with no adapter yet: what Connect your extensions counts.
  const npm = "/home/you/.pi/agent/npm/node_modules";
  const loaded = ["pi-subagents", "pi-web-access"].map((name) => ({ source: "extension", sourceInfo: { path: `${npm}/${name}/index.ts`, source: `npm:${name}`, scope: "user", origin: "package", baseDir: `${npm}/${name}` } }));
  extension({ on() {}, events: { on: (channel, handler) => bus.set(channel, handler), emit() {} }, registerCommand: (_name, options) => { command = options; }, getCommands: () => loaded, getAllTools: () => [] });
  // What other extensions declared: the permission extension sends its questions, and one has an event of its own.
  bus.get("notifier:declare")({ v: 1, source: "permissions", events: [{ id: "permission" }] });
  bus.get("notifier:declare")({ v: 1, source: "todo", events: [{ id: "todo.all-done", name: "All tasks done", when: "every task in the list is done" }] });
  const terminal = piScreen({ rows: 34, width: 86 });
  command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui });
  await until(() => terminal.shown().join("").includes("All notifications"), "the page");
  await wait(50);
  return { groups: [{ lines: terminal.shown() }], width: 86 };
}

/**
 * The browser settings page, served by its real server from the sample session, as `/super-footer web` opens it, with
 * the footer's clock running. Runs in the parent process: the page is recorded while the server answers. Its changes
 * are saved, as Pi saves them, to a settings file in a temporary folder of its own.
 */
async function servePage(folder) {
  const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
  const theme = loadThemeFromPath(join(THEMES, "dark.json"), "truecolor");
  const { startWebServer } = await import("../extensions/super-footer/web/server.ts");
  const { frameNow, stateOf, variantsNow } = await import("../extensions/super-footer/web/state.ts");
  const { createSettingsStore } = await import("../extensions/super-footer/settings.ts");
  const { changeFor, readAction } = await import("../extensions/super-footer/web/actions.ts");
  const { SAMPLE } = await import("../extensions/super-footer/preview.ts");
  const { words } = await import("../extensions/super-footer/copy.ts");
  const store = createSettingsStore(join(folder, "super-footer.json"), words);
  const inputs = (settings = store.current) => ({ theme, settings: { ...settings, glyphs: "nerd" }, words, snapshot: { ...SAMPLE, statuses: [] }, segments: [], width: 120, at: pageNow(), problem: undefined });
  /** A change the page shows before it is made: the settings it would give, as a save would read them. */
  const tried = (body) => {
    const action = readAction(body);
    const change = action && action.type !== "undo" ? changeFor(action, store.current) : undefined;
    if (!change || "refused" in change) return undefined;
    const result = store.tried(change.change);
    return result.ok ? result.settings : undefined;
  };
  const server = await startWebServer({
    state: () => stateOf(inputs()),
    frame: (preview) => frameNow(inputs(preview === undefined ? undefined : tried(preview))),
    variants: (id) => variantsNow(inputs(), id),
    preview: (body) => (tried(body) ? { ok: true } : { ok: false, why: "not here" }),
    act: (body) => {
      const action = readAction(body);
      const change = action && action.type !== "undo" ? changeFor(action, store.current) : undefined;
      if (!change || "refused" in change) return { ok: false, why: "not here" };
      const saved = store.save(change.change);
      return saved.ok ? { ok: true, changed: saved.before !== saved.after } : { ok: false, why: saved.why };
    },
  }, { idleMs: 120_000, lonelyMs: 120_000 });
  return { url: server.url, close: () => server.close() };
}

/**
 * What the clip of the settings page shows, done with the mouse as a person would: the dashboard preset, which moves;
 * another way modules meet (the dashboard's own is pills apart), then another way blocks end, and another color set; a
 * module dragged from Not shown into a row.
 */
async function playPage(page) {
  await page.rest(1500);
  await page.click("#presets .seg", "Dashboard");
  await page.rest(2500);
  await page.click("#joins .tile-name", "Arrow");
  await page.rest(2200);
  await page.click("#ends .tile-name", "Arrow");
  await page.rest(2200);
  await page.click(".tile-name", "mist");
  await page.rest(2200);
  await page.drag('#tray .chip[data-id="time"]', "#below .row", 0.62);
  await page.rest(3000);
}

// --- From terminal lines to a picture -------------------------------------------------------------------------------

const BACKGROUND = "#15171c";
const FOREGROUND = "#d0d4da";
const PALETTE_16 = ["#15171c", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#d0d4da", "#5c6370", "#ef8891", "#b5e08f", "#f0d197", "#80c3f5", "#d79ae8", "#7ccdd8", "#ffffff"];

function color256(n) {
  if (n < 16) return PALETTE_16[n];
  if (n < 232) { const v = [0, 95, 135, 175, 215, 255]; n -= 16; return `rgb(${v[Math.floor(n / 36)]},${v[Math.floor(n / 6) % 6]},${v[n % 6]})`; }
  const g = 8 + (n - 232) * 10;
  return `rgb(${g},${g},${g})`;
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The Nerd Font characters of pill ends and powerline arrows, drawn as shapes one cell wide and one line high, as the
 * browser settings page draws them: in a browser the font's character stands higher and lower than the pill's fill,
 * where a terminal fits it to the cell.
 */
const SHAPES = { "\ue0b6": "round-left", "\ue0b4": "round-right", "\ue0b0": "arrow-right", "\ue0b2": "arrow-left", "\ue0b7": "thin-left", "\ue0b5": "thin-right" };
/** The context bar's blocks, a full cell and one filled 1/8 to 7/8 from the left, as the page draws them. */
const BLOCKS = { "\u2588": 8, "\u2589": 7, "\u258a": 6, "\u258b": 5, "\u258c": 4, "\u258d": 3, "\u258e": 2, "\u258f": 1 };
const shapeHtml = (char, color) => {
  if (SHAPES[char]) return `<span class="glyph ${SHAPES[char]}" style="--shape:${color}"></span>`;
  const eighths = BLOCKS[char];
  return eighths === 8 ? `<span class="glyph block" style="--shape:${color}"></span>` : `<span class="glyph block part" style="--shape:${color};--part:${eighths / 8}"></span>`;
};

/**
 * A run of text in one style: a whole line high, as a terminal cell is, with its pill ends and arrows as shapes.
 * `nextFilled`: the run after it has a fill too.
 */
function runHtml(text, style, nextFilled) {
  const css = [style.fg && `color:${style.fg}`, style.bg && `background:${style.bg}`, style.bold && "font-weight:bold", style.dim && "opacity:.6", style.italic && "font-style:italic", style.underline && "text-decoration:underline"].filter(Boolean);
  // Two fills side by side meet at a fraction of a pixel: each reaches one pixel into the next, which is drawn over it.
  // Only into a fill: before an end or an arrow on the ground, the pixel would stand above and below its point.
  if (style.bg && nextFilled) css.push(`box-shadow:1px 0 0 0 ${style.bg}`);
  const inner = [...text].map((char) => (SHAPES[char] || BLOCKS[char] ? shapeHtml(char, style.fg ?? FOREGROUND) : escape(char))).join("");
  return css.length || inner.includes("glyph") ? `<span class="run" style="${css.join(";")}">${inner}</span>` : inner;
}

/** One line of SGR-colored text as HTML spans; other escapes (links, cursor marks) are dropped. */
export function lineToHtml(line) {
  let style = {};
  const runs = [];
  const parts = line.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_[^\x07]*\x07/g, "").split(/(\x1b\[[0-9;]*m)/);
  for (const part of parts) {
    const sgr = /^\x1b\[([0-9;]*)m$/.exec(part);
    if (!sgr) {
      if (part) runs.push([part.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ""), { ...style }]);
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
        if (codes[i + 1] === 2) { style[key] = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`; i += 4; }
        else if (codes[i + 1] === 5) { style[key] = color256(codes[i + 2]); i += 2; }
      }
    }
  }
  return runs.map(([text, one], at) => runHtml(text, one, Boolean(runs[at + 1]?.[1].bg))).join("");
}

const blocksOf = (groups) => groups.map(({ label, lines }) => `${label ? `<div class="label">${escape(label)}</div>` : ""}<pre>${lines.map(lineToHtml).join("\n")}</pre>`).join("");

function page({ title, groups, width }) {
  const blocks = blocksOf(groups);
  return `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Term; font-weight: normal; src: local("MapleMono-NF-CN-Regular"), local("MapleMono-NF-Regular"); }
  @font-face { font-family: Term; font-weight: bold; src: local("MapleMono-NF-CN-Bold"), local("MapleMono-NF-Bold"); }
  html, body { margin: 0; background: transparent; }
  #shot { display: inline-block; padding: 18px; }
  .window { background: ${BACKGROUND}; border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.35); overflow: hidden; border: 1px solid #2a2e36; }
  .bar { height: 30px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: #1d2027; border-bottom: 1px solid #2a2e36; font: 12px -apple-system, sans-serif; color: #8a909a; }
  .dot { width: 12px; height: 12px; border-radius: 50%; } .bar .t { margin-left: 10px; }
  .body { padding: 10px 14px 14px; }
  pre { margin: 0; font: 13px/1.35 Term, Menlo, monospace; color: ${FOREGROUND}; width: ${width}ch; white-space: pre; }
  .run { display: inline-block; height: 1.35em; line-height: 1.35em; vertical-align: top; }
  .glyph { display: inline-block; position: relative; width: 1ch; height: 1.35em; vertical-align: top; }
  .glyph::before { content: ""; position: absolute; inset: 0 -0.6px; background: var(--shape); }
  .glyph.round-left::before { border-radius: 100% 0 0 100% / 50% 0 0 50%; }
  .glyph.round-right::before { border-radius: 0 100% 100% 0 / 0 50% 50% 0; }
  .glyph.thin-left::before, .glyph.thin-right::before { inset: 0; background: none; border: 1px solid var(--shape); }
  .glyph.thin-left::before { border-right: 0; border-radius: 100% 0 0 100% / 50% 0 0 50%; }
  .glyph.thin-right::before { border-left: 0; border-radius: 0 100% 100% 0 / 0 50% 50% 0; }
  .glyph.arrow-right::before { clip-path: polygon(0 0, 100% 50%, 0 100%); }
  .glyph.arrow-left::before { clip-path: polygon(100% 0, 0 50%, 100% 100%); }
  .glyph.block.part::before { right: auto; width: calc(var(--part) * 100% + 0.6px); }
  .label { font: 600 11px -apple-system, sans-serif; letter-spacing: .06em; text-transform: uppercase; color: #6f7682; margin: 12px 0 6px; }
  .label:first-child { margin-top: 2px; }
  </style><div id="shot"><div class="window"><div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span class="t">${escape(title)}</span></div><div class="body">${blocks}</div></div></div>`;
}

const STEP = 40;
/**
 * Chrome's screencast gives about 19 frames a second at twice the size: the page is recorded two times slower than it
 * runs (its footer's clock, its CSS animations, the mouse), then played at its own pace.
 */
const SLOW = 2;
/** The footer's clock on the recorded page. */
let pageNow = () => Date.now();
const POINTER = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="white" stroke="black" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

/**
 * Records the page while `play` works it, slowed down by SLOW, with Chrome's screencast; then one frame every 40 ms of
 * the page's own time (the footer moves every 80), with a pointer drawn where the mouse is, since a frame has none.
 */
async function record(send, socket, play, folder, file) {
  const shots = join(folder, "frames", file.replace(/\W/g, "-"));
  mkdirSync(shots, { recursive: true });
  await send("Runtime.evaluate", { expression: `(() => {
    const pointer = document.createElement("img");
    pointer.id = "recorded-pointer";
    pointer.src = "data:image/svg+xml;base64,${Buffer.from(POINTER).toString("base64")}";
    Object.assign(pointer.style, { position: "fixed", left: "-40px", top: "-40px", zIndex: 2147483647, pointerEvents: "none", width: "22px", height: "28px" });
    document.body.append(pointer);
  })()` });
  let mouse = { x: 720, y: 480 };
  const mouseEvent = (params) => send("Input.dispatchMouseEvent", params);
  const point = async (x, y, buttons) => {
    await send("Runtime.evaluate", { expression: `Object.assign(document.getElementById("recorded-pointer").style, { left: "${x - 2}px", top: "${y - 2}px" })` });
    await mouseEvent({ type: "mouseMoved", x, y, buttons, button: buttons ? "left" : "none" });
  };
  const move = async (to, steps = 14, buttons = 0) => {
    for (let index = 1; index <= steps; index++) {
      const eased = 0.5 - Math.cos((index / steps) * Math.PI) / 2;
      await point(mouse.x + (to.x - mouse.x) * eased, mouse.y + (to.y - mouse.y) * eased, buttons);
      await wait(16 * SLOW);
    }
    mouse = { x: to.x, y: to.y };
  };
  const centre = (box, across = 0.5) => ({ x: box.x + box.width * across, y: box.y + box.height / 2 });
  // Pointing at a preset or a look shows it in the preview, which can move what is under it: the target is found again
  // once the mouse is there, and followed until it stays.
  const reach = async (selector, text, across) => {
    for (let tries = 0; tries < 4; tries++) {
      const at = centre(await page.find(selector, text), across);
      if (Math.abs(at.x - mouse.x) < 2 && Math.abs(at.y - mouse.y) < 2) return at;
      await move(at);
      await wait(200 * SLOW);
    }
    return mouse;
  };
  const page = {
    rest: (ms) => wait(ms * SLOW),
    async find(selector, text) {
      const { result } = await send("Runtime.evaluate", { returnByValue: true, expression: `(() => {
        const all = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((node) => node.offsetParent !== null && (${JSON.stringify(text ?? null)} === null || node.textContent.trim().toLowerCase().startsWith(${JSON.stringify((text ?? "").toLowerCase())})));
        const node = all[0];
        if (!node) return null;
        node.scrollIntoView({ block: "nearest" });
        const box = node.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      })()` });
      if (!result.value) throw new Error(`not on the page: ${selector} ${text ?? ""}`);
      return result.value;
    },
    async click(selector, text) {
      const at = await reach(selector, text);
      await mouseEvent({ type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
      await wait(90 * SLOW);
      await mouseEvent({ type: "mouseReleased", ...at, button: "left", buttons: 0, clickCount: 1 });
    },
    async drag(selector, toSelector, across) {
      const at = await reach(selector);
      await mouseEvent({ type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
      const to = centre(await page.find(toSelector), across);
      await move(to, 40, 1);
      await wait(250 * SLOW);
      await mouseEvent({ type: "mouseReleased", ...to, button: "left", buttons: 0, clickCount: 1 });
    },
  };
  // The page's time, slowed: the footer's clock from now on, and every CSS animation.
  const started = Date.now();
  pageNow = () => started + (Date.now() - started) / SLOW;
  await send("Animation.enable");
  await send("Animation.setPlaybackRate", { playbackRate: 1 / SLOW });
  const taken = [];
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method !== "Page.screencastFrame") return;
    taken.push({ at: (message.params.metadata.timestamp * 1000 - started) / SLOW, data: message.params.data });
    send("Page.screencastFrameAck", { sessionId: message.params.sessionId }).catch(() => {});
  });
  await send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await wait(300 * SLOW);
  await play(page);
  await send("Page.stopScreencast");
  pageNow = () => Date.now();
  await send("Animation.setPlaybackRate", { playbackRate: 1 });
  // One frame every 40 ms of the page's time: the last shot taken by then.
  const paths = [];
  let next = 0;
  for (let at = taken[0].at; at <= taken.at(-1).at; at += STEP) {
    while (next + 1 < taken.length && taken[next + 1].at <= at) next++;
    paths.push(join(shots, `${String(paths.length).padStart(4, "0")}.png`));
    writeFileSync(paths.at(-1), Buffer.from(taken[next].data, "base64"));
  }
  encode(paths, STEP, join(root, file));
  console.log(`${file}  ${paths.length} frames of ${STEP} ms, from ${taken.length} taken`);
}

/**
 * Puts a clip's frames together as a lossless animated WebP: it keeps every color of the rainbow and each frame's own
 * time, where a GIF has 256 colors a frame and was seven to ten times the size. Lossless for the browser page too: a
 * lossy frame leaves blocks along what moves (the dragged module's path), and the page's flat colors make the lossless
 * clip the smaller one (2.3 MB against 3.2 MB at quality 82).
 */
function encode(frames, delay, file) {
  execFileSync("img2webp", ["-loop", "0", "-min_size", "-lossless", "-d", String(delay), ...frames, "-o", file], { stdio: "ignore" });
}

/** Shoots `#shot` of each page with a headless Chrome over its debugging protocol, at twice the size. */
async function shoot(pages, folder) {
  const profile = join(folder, "chrome");
  // Twice the size by Chrome's own scale, not by emulation: with an emulated scale, a page's hover is worked out at half
  // the mouse's place while a frame is taken, and the screencast gives CSS pixels.
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--hide-scrollbars", "--no-first-run", "--force-device-scale-factor=2", "about:blank"], { stdio: "ignore" });
  try {
    const portFile = join(profile, "DevToolsActivePort");
    await until(() => existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n"), "Chrome");
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
    await new Promise((done, failed) => { socket.onopen = done; socket.onerror = failed; });
    let id = 0;
    const waiting = new Map();
    socket.onmessage = ({ data }) => { const message = JSON.parse(data); waiting.get(message.id)?.(message); };
    const send = (method, params = {}) => new Promise((done, failed) => {
      const own = ++id;
      waiting.set(own, (message) => (message.error ? failed(new Error(`${method}: ${message.error.message}`)) : done(message.result)));
      socket.send(JSON.stringify({ id: own, method, params }));
    });
    await send("Page.enable");
    await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    for (const { html, url, file, frames, delay, play, still } of pages) {
      const source = join(folder, "page.html");
      if (html) writeFileSync(source, html);
      await send("Emulation.setDeviceMetricsOverride", { width: url ? 1440 : 1800, height: url ? 960 : 1400, deviceScaleFactor: 0, mobile: false });
      await send("Page.navigate", { url: url ?? `file://${source}` });
      await wait(url ? 2500 : 400);
      await send("Runtime.evaluate", { expression: "document.fonts.ready", awaitPromise: true });
      if (play) {
        await record(send, socket, play, folder, file);
        continue;
      }
      const { result } = await send("Runtime.evaluate", { expression: url ? "JSON.stringify({x:0,y:0,width:innerWidth,height:innerHeight})" : "JSON.stringify(document.getElementById('shot').getBoundingClientRect())", returnByValue: true });
      const box = JSON.parse(result.value);
      const clip = { x: box.x, y: box.y, width: Math.ceil(box.width), height: Math.ceil(box.height), scale: 1 };
      mkdirSync(dirname(join(root, file)), { recursive: true });
      if (!frames) {
        const { data } = await send("Page.captureScreenshot", { format: "png", clip });
        writeFileSync(join(root, file), Buffer.from(data, "base64"));
        console.log(`${file}  ${clip.width} x ${clip.height} (shot at 2x)`);
        continue;
      }
      // Each frame in the same window, only its lines changed, so nothing but the effects moves.
      const shots = join(folder, "frames", file.replace(/\W/g, "-"));
      mkdirSync(shots, { recursive: true });
      const paths = [];
      for (const [index, blocks] of frames.entries()) {
        await send("Runtime.evaluate", { expression: `document.querySelector(".body").innerHTML = ${JSON.stringify(blocks)}` });
        const { data } = await send("Page.captureScreenshot", { format: "png", clip });
        paths.push(join(shots, `${String(index).padStart(4, "0")}.png`));
        writeFileSync(paths.at(-1), Buffer.from(data, "base64"));
      }
      encode(paths, delay, join(root, file));
      if (still) copyFileSync(paths[0], join(root, still));
      console.log(`${file}  ${clip.width} x ${clip.height}, ${frames.length} frames of ${delay} ms (shot at 2x)${still ? `; first frame ${still}` : ""}`);
    }
    socket.close();
  } finally {
    const ended = new Promise((done) => chrome.once("exit", done));
    chrome.kill();
    await ended;
  }
}

// --- Main -----------------------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const child = args.indexOf("--draw");
if (child >= 0) {
  const name = args[child + 1];
  const drawn = await PICTURES[name].draw();
  // A clip is more than a pipe holds: leave only once all of it is written.
  await new Promise((done) => process.stdout.write(JSON.stringify(drawn), done));
  process.exit(0);
}

const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : Object.keys(PICTURES);
const { temporarySync } = await import("../test/support/temporary.mjs");
const folder = temporarySync("readme-images-");
try {
  const pages = [];
  const servers = [];
  for (const name of only) {
    if (PICTURES[name].page) {
      if (args.includes("--text")) continue;
      const own = join(folder, name);
      mkdirSync(own, { recursive: true });
      const served = await PICTURES[name].page(own);
      servers.push(served);
      pages.push({ file: PICTURES[name].file, url: served.url, play: PICTURES[name].play });
      continue;
    }
    const home = join(folder, name);
    mkdirSync(home, { recursive: true });
    const drawn = JSON.parse(execFileSync(process.execPath, ["--no-warnings", fileURLToPath(import.meta.url), "--draw", name], { cwd: root, env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: join(home, ".pi", "agent") }, maxBuffer: 1 << 26, encoding: "utf8" }));
    const groups = drawn.groups ?? drawn.frames[0];
    if (args.includes("--text")) {
      const plain = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
      console.log(`== ${name}`);
      for (const { label, lines } of groups) { if (label) console.log(`-- ${label}`); for (const line of lines) console.log(plain(line)); }
      continue;
    }
    pages.push({ file: PICTURES[name].file, html: page({ title: PICTURES[name].title, groups, width: drawn.width }), frames: drawn.frames?.map(blocksOf), delay: drawn.delay, still: PICTURES[name].still });
  }
  if (pages.length) await shoot(pages, folder);
  for (const served of servers) await served.close();
} finally {
  rmSync(folder, { recursive: true, force: true });
}
