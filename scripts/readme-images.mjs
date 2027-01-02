#!/usr/bin/env node
// The pictures in the READMEs. Those of the extensions are drawn by their real views with sample data, in Pi's own light
// theme, the diagrams by `readme-diagrams.mjs`; a headless Chrome shoots them. A maintainer's tool, not part of
// `npm run check`: run it after a change to what a picture shows, and look at the pictures before committing them.
//
// The footer's pictures move: each frame is drawn by the footer's own view at its own moment (one frame every 80 ms, as
// in the terminal), shot, and put together as an animated WebP. A clip starts where its last frame leads back to its
// first, so it loops without a jump. The browser settings page is recorded while a script works it with the mouse.
//
//   node scripts/readme-images.mjs [--only <name,...>] [--text]
//
// --text prints the drawn lines instead of shooting them (the first frame of a clip). Needs Google Chrome, img2webp and
// cwebp (libwebp), and the Maple Mono NF font (https://github.com/subframe7536/maple-font) for the footer's Nerd Font
// characters. Each picture is drawn in a process of its own, with a home folder of its own.
import { execFile, execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { DIAGRAMS, diagramPage } from "./readme-diagrams.mjs";
import { BACKGROUND, FOREGROUND, runsOfLine } from "./readme-runs.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const THEMES = join(root, "node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * Parts of the browser settings page, each cut out from the top of `from` to the foot of `to` (a selector, and how its
 * text starts), after the clicks of `before`; those of `after` put the page back.
 */
const PAGE_PARTS = [
  { name: "layout", margin: 8, from: [".stage-head"], to: [".row-tools"], before: [["#presets .seg", "Dashboard"]] },
  { name: "library", from: [".tray-head"], to: ["#tray-chips > *:last-child"] },
  { name: "style", from: ["#side-tabs"], to: ["#join-field"] },
  { name: "fill-color", from: ["#fills"], before: [["#fills .drawer-toggle"]], after: [["#fills .drawer-toggle"]] },
  { name: "ends", from: ["#ends-outer-field"], to: ["#ends-inner-field"] },
  { name: "colors", from: ["#panel .field", "Colors"] },
  { name: "effects", from: ["#side-tabs"], to: ["#settings .field", "Space around"], before: [["#side-tabs .seg", "Effects"]] },
  { name: "module", from: [".inspector-part > *"], to: ["#inspector .field", "Fill"], before: [['#below .mod[data-id="context"]'], ["#inspector .drawer-toggle"]] },
  { name: "module-more", from: ["#inspector .field", "Text contrast"], to: [".inspector-part:last-child > *:last-child"] },
  { name: "theme", margin: 0, from: ["#themes"], before: [["#theme"]] },
];

/** Each picture: where it goes, its caption in the window's title, and how it is drawn. */
const PICTURES = {
  "permissions-question": { file: "extensions/permissions/images/question.png", title: "Pi wants to run a command", draw: drawQuestion },
  "permissions-page": { file: "extensions/permissions/images/main-page.png", title: "/permissions", draw: drawPermissionsPage },
  ...Object.fromEntries([
    ["mode", "Permission mode"], ["sandbox", "Sandbox"], ["approve-for-me", "Approve for me"], ["folders", "Folders Pi can work in"], ["commands", "Rules for commands"],
    ["tools", "Tools from extensions"], ["passwords", "Passwords and keys"], ["decisions", "Recent decisions"], ["session", "Allowed for this session only"],
    ["diagnostics", "Permission diagnostics"],
  ].map(([name, row]) => [`permissions-${name}`, { file: `extensions/permissions/images/${name}.png`, title: `/permissions: ${row}`, draw: () => drawPermissionsPage(row) }])),
  "super-footer-presets": { file: "extensions/super-footer/images/presets.webp", title: "Super Footer: the four presets, while Pi works", draw: drawPresets },
  // Its first frame is also the picture of the super-footer package in Pi's package gallery, which shows a still.
  "super-footer-looks": { file: "extensions/super-footer/images/looks.webp", title: "Super Footer: signs and blocks, joins, ends and fills, in eight color sets", draw: drawLooks, still: "extensions/super-footer/images/gallery.png" },
  "super-footer-effects": { file: "extensions/super-footer/images/effects.webp", title: "Super Footer: flow, shimmer, breath, moving border", draw: drawEffects },
  "super-footer-page": { file: "extensions/super-footer/images/main-page.png", title: "/super-footer", draw: drawFooterPage },
  "super-footer-web": { file: "extensions/super-footer/images/web.webp", page: servePage, play: playPage },
  // The parts of the browser settings page, each cut out of it.
  "super-footer-parts": { page: servePage, parts: PAGE_PARTS },
  "notifier-page": { file: "extensions/notifier/images/settings.png", title: "/notifier", draw: drawNotifierPage },
  "notifier-event": { file: "extensions/notifier/images/event.png", title: "/notifier: the page of an event", draw: () => drawNotifierPage("Pi finished") },
  "notifier-sounds": { file: "extensions/notifier/images/sounds.png", title: "/notifier: Sound to play", draw: () => drawNotifierPage("Pi finished", "Sound to play") },
  "notifier-connect": { file: "extensions/notifier/images/connect.png", title: "/notifier: Connect your extensions", draw: () => drawNotifierPage("Connect your extensions") },
  "notifier-connect-one": { file: "extensions/notifier/images/connect-one.png", title: "/notifier: an extension to connect", draw: () => drawNotifierPage("Connect your extensions", "pi-subagents") },
  "notifier-your-sounds": { file: "extensions/notifier/images/your-sounds.png", title: "/notifier: Your sounds", draw: () => drawNotifierPage("Your sounds") },
  "toolsets-page": { file: "extensions/toolsets/images/main-page.png", title: "/toolset", draw: () => drawToolsetsPage() },
  "toolsets-set": { file: "extensions/toolsets/images/set-page.png", title: "/toolset: the page of a set", draw: () => drawToolsetsPage("review") },
  "sync-page": { file: "extensions/sync/images/main-page.png", title: "/sync", draw: () => drawSyncPage() },
  "sync-location": { file: "extensions/sync/images/location-page.png", title: "/sync: the configurations of a location", draw: () => drawSyncPage("pi-settings", "`Configurations") },
  "sync-branches": { file: "extensions/sync/images/branches.png", title: "/sync: the branches of a Git location", draw: () => drawSyncPage("pi-settings") },
  "sync-add": { file: "extensions/sync/images/add-location.png", title: "/sync: Add a sync location", draw: () => drawSyncPage("Add a sync location") },
  "sync-templates": { file: "extensions/sync/images/templates.png", title: "/sync: Add from a template", draw: () => drawSyncPage("pi-settings", "`Configurations", "Add from a template") },
  "sync-sessions": { file: "extensions/sync/images/sessions.png", title: "/sync: the Pi sessions of a location", draw: () => drawSyncPage("pi-settings", "`Sessions") },
  "sync-sign-in": { file: "extensions/sync/images/sign-in.png", title: "/sync: Sign in again", draw: () => drawSyncPage("pi-settings", "Sign in again") },
  "sync-question": { file: "extensions/sync/images/question.png", title: "/sync: a file changed on both sides", draw: () => drawSyncPage("Dropbox", "Sync now") },
};

/** The diagrams, with those of a README that is not published, where this repository has one. */
const PRIVATE = join(root, "scripts/private-diagrams.mjs");
for (const [name, { file, draw }] of Object.entries({ ...DIAGRAMS, ...(existsSync(PRIVATE) ? (await import(PRIVATE)).DIAGRAMS : {}) })) PICTURES[name] = { file, diagram: draw };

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

/** The main page of /permissions, or the page of one of its rows, with a few rules saved and a few decisions made. */
async function drawPermissionsPage(row) {
  const { box, pi, terminal } = await permissionsPi({ rows: row ? 44 : 34, full: row !== undefined });
  const rule = (rule, scope = "global") => pi.permissions.rules.apply({ kind: "add", scope, rule });
  for (const [prefix, decision] of [[["npm", "test"], "allow"], [["git", "push"], "ask"], [["rm", "-rf"], "deny"]]) await rule({ type: "command", prefix, decision });
  if (row) {
    const { SENDS } = await import("../src/permissions/delegate/state.ts");
    await rule({ type: "directory", path: join(box.home, "dev", "shared"), access: "read-only" });
    await rule({ type: "directory", path: join(box.home, "dev", "private"), access: "blocked" });
    await rule({ type: "secret", pattern: "~/notes/**" });
    await rule({ type: "exception", pattern: "**/.env.test" });
    await rule({ type: "command", prefix: ["npm", "run", "build"], decision: "allow" }, "project");
    const search = pi.tools.find((tool) => tool.name === "web_search");
    await pi.permissions.rules.apply({ kind: "add", scope: "global", rule: { type: "tool", tool: search.name, decision: "allow", source: search.sourceInfo.source } });
    if (row === "Approve for me") await pi.permissions.rules.apply({ kind: "delegate", settings: { bar: "high", answering: { provider: "typesafe", model: "jev-latest", sends: SENDS } } });
    if (row === "Allowed for this session only") {
      await rule({ type: "command", prefix: ["docker", "compose", "up"], decision: "allow" }, "session");
      await rule({ type: "directory", path: "/srv/docs", access: "read-only" }, "session");
    }
    if (row === "Recent decisions") {
      await pi.call("read", { path: join(box.project, "README.md") });
      await pi.bash("npm test");
      await pi.call("read", { path: join(box.project, ".env") });
      const asked = pi.bash("git push origin main");
      await until(() => terminal.shown().length > 5, "the question");
      terminal.press(ENTER);
      await asked;
      await pi.bash("rm -rf build");
    }
  }
  pi.command("");
  await until(() => terminal.shown().length > 5, "the page");
  await wait(100);
  if (row) await choose(terminal, row);
  return { groups: [{ lines: terminal.shown() }], width: 86 };
}

/** `full`: with the sandbox on (a stand-in for it, so that nothing runs), and tools from other extensions. */
async function permissionsPi({ rows = 34, full = false } = {}) {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme("light"); } catch { /* already */ }
  const { machine, startPi, trusting } = await import("../test/permissions/support/fake-pi.mjs");
  const { piScreen } = await import("../test/permissions/support/pi-screen.mjs");
  const { mkdir, writeFile } = await import("node:fs/promises");
  const box = await machine();
  // The project as a reader's would be: under the home folder, so that it is shown as ~/dev/app.
  box.project = join(box.home, "dev", "app");
  for (const folder of [".git", "src"]) await mkdir(join(box.project, folder), { recursive: true });
  await writeFile(join(box.project, "README.md"), "x");
  await trusting(box);
  const own = {};
  if (full) {
    const { BUILTINS } = await import("../test/permissions/support/fake-pi.mjs");
    const { putSandbox } = await import("../test/permissions/support/settings.mjs");
    putSandbox(box.runtimeDir, { enabled: true, guided: true, writable: ["~/.npm"] });
    for (const folder of ["shared", "private"]) await mkdir(join(box.home, "dev", folder), { recursive: true });
    await writeFile(join(box.project, ".env"), "x");
    const from = (name, source, description) => ({ name, description, parameters: { type: "object", properties: { query: { type: "string" } } }, sourceInfo: { source: `npm:${source}`, path: `/home/you/.pi/agent/npm/node_modules/${source}/index.ts` } });
    own.tools = [...BUILTINS, from("web_search", "pi-web-access", "Searches the web."), from("fetch_page", "pi-web-access", "Reads a web page."), from("subagent", "pi-subagents", "Gives a task to a subagent.")];
    const backend = { updateConfig() {}, async initialize() {}, async wrapWithSandbox(command) { return command; }, getSandboxViolationStore: () => ({ getViolationsForCommand: () => [] }), async reset() {} };
    own.sandbox = { load: async () => backend, platform: "darwin", temporary: box.temporary, run: async () => 0, environment: () => ({ PATH: "" }) };
    own.modelRegistry = { findOfType: (type, provider, id) => (type === "classifier" ? { provider, id } : undefined), classify: async () => ({ stopReason: "error" }) };
  }
  const pi = await startPi(box, { mode: "tui", cwd: box.project, ...own });
  if (full) await pi.permissions.sandbox.whenStarted();
  const terminal = piScreen({ rows, width: 86 });
  pi.ui.custom = Object.assign((factory, options) => terminal.ui.custom(factory, options), { whole: true });
  return { box, pi, terminal };
}

/** The footer's four presets, under a session at work, with the rows above the input box; each moves as it does. */
async function drawPresets() {
  const { clip, settingsOf, PRESET_NAMES } = await footer();
  return clip(PRESET_NAMES.map((name) => ({ label: name, settings: settingsOf({ use: name }) })), 75);
}

/**
 * A few of the looks, each with another color set, on the balanced preset's rows: spaces or a sign between texts,
 * and blocks with each kind of fill, join and end. Not every combination: one of each kind.
 */
async function drawLooks() {
  const { clip, settingsOf, ALL } = await footer();
  const looks = [
    ["plain, studio", "studio", {}],
    ["plain, a line between, catppuccin", "catppuccin", { join: "line" }],
    ["plain, a dot between, tokyo-night", "tokyo-night", { join: "dot" }],
    ["separate blocks, round ends, soft fill, rose-pine", "rose-pine", { fill: "soft" }],
    ["powerline: arrows, solid fill, gruvbox", "gruvbox", { join: "arrow", ends: { outer: "flat", inner: "arrow" }, fill: "solid" }],
    ["slanted, solid fill, dracula", "dracula", { join: "slant", ends: { outer: "slant-up", inner: "slant-up" }, fill: "solid" }],
    ["flames, fading ends, kanagawa", "kanagawa", { join: "flame", ends: { outer: "fade", inner: "fade" } }],
    ["one blue, flat edges, slanted ends, nord", "nord", { join: "flat", fill: "soft", fillColor: { color: "blue", saturation: 60 }, ends: { outer: "slant-up", inner: "slant-down" } }],
  ];
  // Without the light over a running tool: it goes round in a time of each look's own, which no short clip of eight
  // fits. The clip of the effects shows it.
  return clip(looks.map(([label, palette, look]) => ({ label, settings: settingsOf({ use: "balanced", ...look, palette, effects: { ...ALL, shimmer: false } }), last: 3 })), 75);
}

/**
 * Each moving effect by what Pi does, on the dashboard preset, with the line under the input box flowing: twelve
 * seconds, so the breath's 2.4 s and the line's 6 s come round too.
 */
async function drawEffects() {
  const { clip, settingsOf } = await footer();
  const settings = settingsOf({ use: "dashboard" });
  return clip([
    { label: "a tool running, or Pi writing: a light passes over it; the thinking level and the line under the input box flow", settings, snapshot: { activity: { tools: [["bash", 2]] } } },
    { label: "waiting for the model: it breathes", settings, snapshot: { activity: { phase: "waiting", tools: [] } } },
    { label: "compacting: so does the context", settings, snapshot: { activity: { phase: "compacting", tools: [] } } },
  ], 150);
}

async function footer() {
  const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
  const theme = loadThemeFromPath(join(THEMES, "light.json"), "truecolor");
  const { SAMPLE } = await import("../extensions/super-footer/preview.ts");
  const { compose } = await import("../extensions/super-footer/compose.ts");
  const { createFooterView, FRAME } = await import("../extensions/super-footer/view.ts");
  const { styleText, truncateToWidth } = await import("@earendil-works/pi-tui");
  const { borderColors } = await import("../extensions/super-footer/editor-line.ts");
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
        look: () => ({ palette: settings.palette, fillColor: settings.fillColor, effects: settings.effects, busy: true, plain: false, rowGap: settings.rowGap }),
      }, undefined, () => at);
      return () => view.render(WIDTH);
    };
    const [above, below] = [part(true), part(false)];
    // The input box's line: with the border effect, flowing as the terminal draws it while Pi works.
    const input = settings.effects.border
      ? () => borderColors(WIDTH, at / FRAME, true).map((fg) => styleText("━", { fg }, "truecolor")).join("")
      : () => theme.fg("dim", truncateToWidth(`─ ${words.menu.layout.input} ${"─".repeat(WIDTH)}`, WIDTH, ""));
    return () => { const lines = [...above(), input(), ...below()]; return last ? lines.slice(-last) : lines; };
  };
  /** `length` frames of every group at once, from the first moment where the frame after the last is the first again. */
  const clip = (groups, length) => {
    const views = groups.map(viewOf);
    views.forEach((draw) => draw());
    const moments = [];
    for (let frame = 0; frame < length * 3; frame++) { at = frame * FRAME; moments.push(views.map((draw) => draw())); }
    const same = (a, b) => JSON.stringify(moments[a]) === JSON.stringify(moments[b]);
    const start = [...Array(length * 2).keys()].find((from) => same(from, from + length));
    if (start === undefined) {
      const loops = (index) => [...Array(length * 2).keys()].some((from) => JSON.stringify(moments[from][index]) === JSON.stringify(moments[from + length][index]));
      throw new Error(`no ${length}-frame loop for ${groups.filter((_, index) => !loops(index)).map((group) => group.label).join("; ")}`);
    }
    const frames = moments.slice(start, start + length).map((lines) => groups.map((group, index) => ({ label: group.label, lines: lines[index] })));
    return { frames, delay: FRAME, width: WIDTH };
  };
  return { clip, settingsOf, ALL, PRESET_NAMES };
}

/** /notifier's settings page, or the page that `rows`, chosen one after the other, lead to. */
async function drawNotifierPage(...rows) {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme("light"); } catch { /* already */ }
  const { piScreen } = await import("../test/permissions/support/pi-screen.mjs");
  const { default: extension } = await import("../extensions/notifier/index.ts");
  if (rows.length === 1 && rows[0] === "Connect your extensions") {
    // One user adapter whose extension is absent in this session, so the screenshot shows all three groups.
    const adapters = join(process.env.PI_CODING_AGENT_DIR, "pi-lot-pack", "notifier-adapters");
    mkdirSync(adapters, { recursive: true });
    writeFileSync(join(adapters, "pi-review.json"), JSON.stringify({
      v: 1,
      source: "pi-review",
      events: [{ id: "pi-review.done", name: "Review finished", when: "a review finishes", on: "review:done" }],
    }));
  }
  let command;
  const bus = new Map();
  const hooks = new Map();
  // Permissions brings its own adapter; two extensions from packages have no adapter yet.
  const npm = "/home/you/.pi/agent/npm/node_modules";
  const loaded = [
    { source: "extension", sourceInfo: { path: join(root, "extensions/permissions/index.ts"), source: "local", scope: "user", origin: "local" } },
    ...["pi-subagents", "pi-web-access"].map((name) => ({ source: "extension", sourceInfo: { path: `${npm}/${name}/index.ts`, source: `npm:${name}`, scope: "user", origin: "package", baseDir: `${npm}/${name}` } })),
  ];
  const silentTerminal = { input: () => ({ on() {}, off() {} }), write() {}, atExit: () => () => {} };
  extension({
    on: (name, handler) => hooks.set(name, handler),
    events: { on: (channel, handler) => bus.set(channel, handler), emit() {} },
    registerCommand: (_name, options) => { command = options; },
    getCommands: () => loaded,
    getAllTools: () => [],
  }, silentTerminal);
  hooks.get("session_start")?.({}, { hasUI: true });
  // What another extension declared directly through the protocol.
  bus.get("notifier:declare")({ v: 1, source: "todo", events: [{ id: "todo.all-done", name: "All tasks done", when: "every task in the list is done" }] });
  if (rows.length) {
    // A sound of the user's, as importing one leaves it.
    const sounds = join(process.env.PI_CODING_AGENT_DIR, "pi-lot-pack", "notifier-sounds");
    mkdirSync(sounds, { recursive: true });
    copyFileSync(join(root, "extensions/notifier/sounds/bell.wav"), join(sounds, "front-door.wav"));
  }
  const terminal = piScreen({ rows: 44, width: 86 });
  command.handler("", { mode: "tui", hasUI: true, ui: terminal.ui });
  await until(() => terminal.shown().join("").includes("All notifications"), "the page");
  await wait(50);
  for (const row of rows) await choose(terminal, row);
  // To an extension that is not connected: the row of an adapter names where this checkout is.
  if (rows.at(-1) === "Connect your extensions") { terminal.press(DOWN); await wait(50); }
  return { groups: [{ lines: terminal.shown() }], width: 86 };
}

const ENTER = "\r";
const DOWN = "\x1b[B";

const plainLines = (terminal) => terminal.shown().map((line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, ""));

/** Moves to the row or action that starts with `label` and opens it, as the user does; waits until another page is shown. */
async function choose(terminal, label) {
  const chosen = () => plainLines(terminal).find((line) => line.includes("→"))?.replace(/^.*→ (\[.\] )?/, "") ?? "";
  for (let moves = 0; !chosen().startsWith(label); moves++) {
    if (moves > 80) throw new Error(`no row ${label}:\n${plainLines(terminal).join("\n")}`);
    const before = chosen();
    terminal.press(DOWN);
    await wait(15);
    if (chosen() === before) { terminal.press("\t"); await wait(15); }
  }
  const title = () => plainLines(terminal).slice(0, 4).join("");
  const before = title();
  terminal.press(ENTER);
  await until(() => terminal.shown().length > 5 && title() !== before && !/(Reading|Checking|Syncing)[^.]*…/.test(plainLines(terminal).join(" ")), `the page of ${label}`);
  await wait(100);
}

/** A modelled terminal in Pi's light theme, with what it shows as text, and a key press that waits for `text`. */
async function pageTerminal(rows) {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme("light"); } catch { /* already */ }
  const { piScreen } = await import("../test/permissions/support/pi-screen.mjs");
  const terminal = piScreen({ rows, width: 86 });
  // A row that opens a page shows › in place of its last sign.
  const shows = async (label) => { const text = label.replace(/…$/, ""); await until(() => terminal.shown().join("").includes(text), text); await wait(50); };
  const press = async (keys, text) => { for (const key of keys) { terminal.press(key); await wait(20); } await shows(text); };
  return { terminal, shows, press, drawn: () => ({ groups: [{ lines: terminal.shown() }], width: 86 }) };
}

/** The page of /super-footer in the terminal, with the balanced preset in use and two commands of the user's. */
async function drawFooterPage() {
  const { terminal, shows, drawn } = await pageTerminal(34);
  const { settingsOf } = await footer();
  const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
  const theme = loadThemeFromPath(join(THEMES, "light.json"), "truecolor");
  const { previewLines } = await import("../extensions/super-footer/preview.ts");
  const { openMenu } = await import("../extensions/super-footer/menu.ts");
  const { words } = await import("../extensions/super-footer/copy.ts");
  const settings = settingsOf({ use: "balanced" });
  const commands = [{ name: "weather", cmd: ["weather", "--short"], every: 600, allowed: true }, { name: "queue", cmd: ["queue", "count"], every: 60, allowed: false }];
  void openMenu({ mode: "tui", hasUI: true, ui: terminal.ui }, {
    words, file: "super-footer.json", allowedFile: "", nerdFound: true, check: () => [], commands: () => commands, allow() {}, mode: () => "ask", setMode() {},
    read: () => ({ settings: { ...settings, glyphs: "auto" }, problem: undefined }), save: () => ({ ok: true }), openWeb: async () => {},
    preview: (width) => previewLines(theme, settings, words, width, { statuses: [], segments: [] }),
  });
  await shows(words.menu.check.label);
  return drawn();
}

/** The page of /toolset with a set of the user's, or that set's own page, with the permission extension installed. */
async function drawToolsetsPage(open) {
  const { terminal, shows, press, drawn } = await pageTerminal(open ? 48 : 34);
  const { openToolsets } = await import("../extensions/toolsets/pages.ts");
  const { PRESETS } = await import("../src/toolsets/model.ts");
  const { words } = await import("../extensions/toolsets/copy.ts");
  const sets = [...PRESETS, { name: "review", tools: ["read", "grep", "find", "ls", "web_search"], bash: "read-only", network: true, key: "ctrl+alt+r", instructions: "Only describe changes. Do not make them.", from: "read-only" }];
  const read = (changes, sendsOut) => ({ lookable: true, current: true, look: { finding: { changes, sendsOut } } });
  const tools = [
    ...["read", "edit", "write", "grep", "find", "ls"].map((name) => ({ name, lookable: false })),
    { name: "web_search", source: "npm:pi-web-access", ...read("no", "yes") },
    { name: "subagent", source: "npm:pi-subagents", lookable: true },
  ];
  void openToolsets({ mode: "tui", ui: terminal.ui }, {
    sets: () => sets, active: () => "normal", use: () => undefined, save: async () => true, remove: async () => true,
    sandboxed: () => true, hasSandbox: () => true, canLook: () => true, tools: async () => tools, look: async () => undefined,
  });
  await shows(words.page.new);
  if (open) {
    await press(["\t", ENTER], words.page.editTitle);
    await press([...sets.slice(0, sets.findIndex((set) => set.name === open)).map(() => DOWN), ENTER], words.page.setTitle(open));
  }
  return drawn();
}

/**
 * The page of /sync with a Git repository and a folder, or the page that `rows`, chosen one after the other, lead to (a
 * row that starts with ` is the tab of that name, gone to with `). The
 * repository is one in the picture's own home folder, which Git reaches under a sample address; nothing reaches the
 * network. Its list and files are written as a sync writes them.
 */
async function drawSyncPage(...rows) {
  const { terminal, shows, drawn } = await pageTerminal(40);
  const home = process.env.HOME;
  const url = "https://github.com/your-name/pi-settings.git";
  const bare = join(home, "pi-settings.git");
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", bare]);
  const gitConfig = (path) => writeFileSync(join(home, ".gitconfig"), `[url "file://${path}"]\n\tinsteadOf = ${url}\n[user]\n\tname = you\n\temail = you@example.com\n`);
  gitConfig(bare);
  // SSH answers as GitHub does for a repository that this computer has no access to, without a connection.
  const ssh = join(home, "no-ssh.sh");
  writeFileSync(ssh, "#!/bin/sh\necho 'ERROR: Repository not found.' >&2\nexit 1\n", { mode: 0o755 });
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9" });
  const { TEMPLATES } = await import("../extensions/sync/templates.ts");
  const { settingsPath } = await import("../extensions/sync/paths.ts");
  const { words } = await import("../extensions/sync/copy.ts");
  const { gitDriver } = await import("../extensions/sync/drivers/git.ts");
  const { fsDriver } = await import("../extensions/sync/drivers/fs.ts");
  const { addToList } = await import("../extensions/sync/test/list.mjs");
  const { folderOf } = await import("../extensions/sync/sessions.ts");
  const { default: extension } = await import("../extensions/sync/index.ts");
  const items = TEMPLATES.flatMap((template) => template.items).filter((item) => ["pi-settings", "pi-keybindings", "pi-agents", "super-footer", "notifier"].includes(item.id)).map(({ caution: _caution, ...item }) => item);
  const keys = items.filter((item) => item.id === "pi-keybindings");
  const dropbox = join(home, "Dropbox");
  mkdirSync(dropbox, { recursive: true });
  for (const [driver, options, list] of [[gitDriver, { url, branch: "main" }, items], [fsDriver, { folder: dropbox }, keys]]) {
    const added = await addToList(driver.create(options, { folder: join(home, "writer") }), list);
    if (added !== "done") throw new Error(`the list was not written: ${added}`);
  }
  // A second branch, which another computer made.
  const main = execFileSync("git", ["--git-dir", bare, "rev-parse", "refs/heads/main"], { encoding: "utf8" }).trim();
  execFileSync("git", ["--git-dir", bare, "update-ref", "refs/heads/laptop", main]);
  mkdirSync(dirname(settingsPath(agentDir)), { recursive: true });
  // The same file, different on both sides: what a sync asks about.
  writeFileSync(join(agentDir, "keybindings.json"), '{ "app.clear": "ctrl+l" }\n');
  writeFileSync(join(dropbox, "keybindings.json"), '{ "app.clear": "ctrl+k" }\n');
  const session = (cwd, day, text) => {
    const id = `01a2c0de-0000-7000-8000-00000000010${day}`;
    const folder = join(agentDir, "sessions", folderOf(cwd));
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `2026-12-0${day}T09-00-00-000Z_${id}.jsonl`);
    const entries = [{ type: "session", version: 3, id, timestamp: `2026-12-0${day}T09:00:00.000Z`, cwd }, { type: "message", id: "m0", parentId: null, timestamp: `2026-12-0${day}T09:00:01.000Z`, message: { role: "user", content: [{ type: "text", text }] } }];
    writeFileSync(file, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
    return file;
  };
  // The paths as a reader's would be, not those of the picture's own home folder.
  const mine = session("/home/you/dev/app", 1, "add a search box");
  session("/home/you/dev/app", 2, "fix the login test");
  session("/home/you/dev/site", 3, "write the release notes");
  writeFileSync(settingsPath(agentDir), JSON.stringify({ v: 1, atStart: true, targets: {
    "pi-settings": { type: "git", label: "pi-settings", options: { url, branch: "main" }, joined: items.map((item) => item.id).filter((id) => id !== "pi-agents"), ...(rows.includes("`Sessions") ? { sessions: { folders: [], files: [`${folderOf("/home/you/dev/app")}/${basename(mine)}`] } } : {}) },
    dropbox: { type: "fs", label: "Dropbox", options: { folder: dropbox }, joined: ["pi-keybindings"] },
  } }));
  let command;
  extension({ on() {}, events: { on: () => () => {}, emit() {} }, registerCommand: (_name, options) => { command = options; }, registerShortcut() {} });
  void command.handler("", { mode: "tui", hasUI: true, cwd: "/home/you/dev/app", sessionManager: { getSessionFile: () => mine }, ui: terminal.ui });
  await shows(words.addLocation.label);
  for (const row of rows) {
    // The repository is out of reach from here on: the page that helps to sign in is shown.
    if (row === "Sign in again") gitConfig(join(home, "gone.git"));
    if (row.startsWith("`")) {
      const tab = `[ ${row.slice(1)} ]`;
      for (let moves = 0; !plainLines(terminal).some((line) => line.includes(tab)); moves++) {
        if (moves > 4) throw new Error(`no tab ${tab}:\n${plainLines(terminal).join("\n")}`);
        terminal.press("`");
        await wait(50);
      }
      await until(() => !/Reading[^.]*…/.test(plainLines(terminal).join(" ")), `the tab ${tab}`);
      await wait(100);
    } else await choose(terminal, row);
  }
  return drawn();
}

/**
 * The browser settings page, served by its real server from the sample session, as `/super-footer web` opens it, with
 * the footer's clock running. Runs in the parent process: the page is recorded while the server answers. Its changes
 * are saved, as Pi saves them, to a settings file in a temporary folder of its own.
 */
async function servePage(folder) {
  const { loadThemeFromPath } = await import(join(THEMES, "theme.js"));
  const theme = loadThemeFromPath(join(THEMES, "light.json"), "truecolor");
  const { startWebServer } = await import("../extensions/super-footer/web/server.ts");
  const { frameNow, stateOf, variantsNow } = await import("../extensions/super-footer/web/state.ts");
  const { createSettingsStore } = await import("../extensions/super-footer/settings.ts");
  const { changeFor, readAction } = await import("../extensions/super-footer/web/actions.ts");
  const { SAMPLE } = await import("../extensions/super-footer/preview.ts");
  const { words } = await import("../extensions/super-footer/copy.ts");
  const { VERSION } = await import("@earendil-works/pi-coding-agent");
  const nodeVersion = readFileSync(join(root, ".node-version"), "utf8").trim();
  const statusSamples = [
    { key: "toolset", text: "tool set: read-only" },
    { key: "permissions-sandbox", text: "sandbox on" },
  ];
  const store = createSettingsStore(join(folder, "super-footer.json"), words);
  const inputs = (settings = store.current) => ({ theme, settings: { ...settings, glyphs: "nerd" }, words, snapshot: { ...SAMPLE, version: VERSION, runtime: { name: "node", version: nodeVersion }, statuses: [] }, statusSamples, segments: [], width: 120, at: pageNow(), problem: undefined });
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
 * another way modules meet (the dashboard's own is soft blocks with a space between), then the soft fill's color opened, one
 * picked and its saturation dragged, then another way blocks end, and another color set; a
 * module dragged into a row from the foot of the module library, its list scrolled down to it in its frame while the
 * footer stays where it is; then the side panel's Effects.
 */
async function playPage(page) {
  await page.rest(1500);
  await page.click("#presets .seg", "Dashboard");
  await page.rest(2500);
  await page.click("#joins .tile-name", "Arrow");
  await page.rest(2200);
  await page.click("#fills .drawer-toggle");
  await page.rest(1400);
  await page.click('.swatch-pick[aria-label="purple"]');
  await page.rest(1500);
  await page.drag('.slider-track[aria-label="Saturation"] .slider-thumb', '.slider-track[aria-label="Saturation"]', 0.85);
  await page.rest(1500);
  await page.click("#fills .drawer-toggle");
  await page.rest(1200);
  await page.click("#ends-inner .tile-name", "Arrow");
  await page.rest(2200);
  await page.click(".tile-name", "mist");
  await page.rest(2200);
  // The library's list scrolled down to its foot, in its frame: the footer stays where it is for the drop.
  await page.scroll({ x: 380, y: 700 }, 480);
  await page.rest(1200);
  await page.drag('#tray .chip[data-id="compactions"]', "#below .row", 0.62);
  await page.rest(2500);
  await page.click("#side-tabs .seg", "Effects");
  await page.rest(2500);
}

// --- From terminal lines to a picture -------------------------------------------------------------------------------

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The Super Footer settings page's drawing of cells, put in each picture whole: a picture draws a line as the page does. */
const CELLS = readFileSync(join(root, "extensions/super-footer/web/page/cells.js"), "utf8");

/**
 * Each group's label, and a box for each of its lines with the line's text in it, unseen: the canvas drawn in the box
 * shows the line, the text only brings in the font. `linesOf` gives the lines' runs in the same order.
 */
const blocksOf = (groups) => groups.map(({ label, lines }) => `${label ? `<div class="label">${escape(label)}</div>` : ""}<pre>${lines.map((line) => `<div class="ln">${escape(runsOfLine(line).map((run) => run.text).join(""))}</div>`).join("")}</pre>`).join("");
const linesOf = (groups) => groups.flatMap(({ lines }) => lines.map(runsOfLine));

function page({ title }) {
  return `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Term; font-weight: normal; src: local("MapleMono-NF-CN-Regular"), local("MapleMono-NF-Regular"); }
  @font-face { font-family: Term; font-weight: bold; src: local("MapleMono-NF-CN-Bold"), local("MapleMono-NF-Bold"); }
  html, body { margin: 0; background: transparent; }
  #shot { display: inline-block; padding: 18px; }
  .window { background: ${BACKGROUND}; border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.14); overflow: hidden; border: 1px solid #d9dce1; }
  .bar { height: 30px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: #f1f2f4; border-bottom: 1px solid #d9dce1; font: 12px -apple-system, sans-serif; color: #6b717c; }
  .dot { width: 12px; height: 12px; border-radius: 50%; } .bar .t { margin-left: 10px; }
  .body { padding: 10px 14px 14px; }
  pre { margin: 0; font: 13px/1.35 Term, Menlo, monospace; color: transparent; width: calc(var(--columns) * var(--cell)); white-space: pre; }
  .ln { position: relative; isolation: isolate; height: var(--row-height); }
  canvas.footer-cells { position: absolute; z-index: -1; pointer-events: none; }
  .label { font: 600 11px -apple-system, sans-serif; letter-spacing: .06em; text-transform: uppercase; color: #7a808b; margin: 12px 0 6px; }
  .label:first-child { margin-top: 2px; }
  </style><script>${CELLS}</script><script>
  /** Each line's runs drawn in its box, in cells measured as the settings page measures them; done once all is drawn. */
  window.paintAll = async (lines, columns) => {
    const pres = [...document.querySelectorAll("pre")];
    if (pres.length) { const font = getComputedStyle(pres[0]); await Promise.all(["", "bold "].map((weight) => document.fonts.load(weight + font.fontSize + " " + font.fontFamily))); }
    await document.fonts.ready;
    for (const pre of pres) {
      const cells = FooterCells.quantize(pre);
      pre.style.setProperty("--cell", cells.cell + "px");
      pre.style.setProperty("--row-height", cells.line + "px");
      pre.style.setProperty("--columns", String(columns));
    }
    [...document.querySelectorAll("pre .ln")].forEach((box, at) => FooterCells.paint(box, lines[at], { alpha: lines[at].map((run) => (run.dim ? 0.6 : 1)), ground: ${JSON.stringify(BACKGROUND)}, color: ${JSON.stringify(FOREGROUND)} }));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  };
  </script><div id="shot"><div class="window"><div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span class="t">${escape(title)}</span></div><div class="body"></div></div></div>`;
}

/** The clip of the page: 30 frames a second of the page's own time, at the window's size (drawn at twice it). */
const FPS = 30;
const CLIP = { width: 1440, height: 960 };
/**
 * Chrome's screencast gives too few frames a second for that: the page is recorded SLOW times slower than it runs (its
 * footer's clock, its CSS animations, the mouse), then played at its own pace.
 */
const SLOW = 3;
/** The footer's clock on the recorded page. */
let pageNow = () => Date.now();
const POINTER = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="white" stroke="black" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

/**
 * Records the page while `play` works it, slowed down by SLOW, with Chrome's screencast; then FPS frames a second of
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
  // The page can move what is under the mouse on its way, as when a list still scrolls: the target is found again once the
  // mouse is there, and followed until it stays.
  const reach = async (selector, text, across) => {
    for (let tries = 0; tries < 4; tries++) {
      const at = centre(await page.find(selector, text), across);
      if (Math.abs(at.x - mouse.x) < 2 && Math.abs(at.y - mouse.y) < 2) return at;
      await move(at, Math.max(14, Math.round(Math.hypot(at.x - mouse.x, at.y - mouse.y) / 40)));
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
    /** The mouse to `at` and its wheel turned a few notches down: what is under it scrolls, as a person's would. */
    async scroll(at, by, notches = 6) {
      await move(at);
      for (let notch = 0; notch < notches; notch++) {
        await mouseEvent({ type: "mouseWheel", x: mouse.x, y: mouse.y, deltaX: 0, deltaY: by / notches });
        await wait(60 * SLOW);
      }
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
  // PNG at the window's size, made by Chrome from the page drawn at twice it: far quicker to take than one twice as
  // large, so enough frames come; exact, so what stands still is the same in every frame.
  await send("Page.startScreencast", { format: "png", maxWidth: CLIP.width, maxHeight: CLIP.height, everyNthFrame: 1 });
  await wait(300 * SLOW);
  await play(page);
  await send("Page.stopScreencast");
  pageNow = () => Date.now();
  await send("Animation.setPlaybackRate", { playbackRate: 1 });
  // FPS frames a second of the page's time: the last shot taken by then.
  const paths = [];
  let next = 0;
  for (let index = 0, at = taken[0].at; at <= taken.at(-1).at; index++, at = taken[0].at + (index * 1000) / FPS) {
    while (next + 1 < taken.length && taken[next + 1].at <= at) next++;
    paths.push(join(shots, `${String(paths.length).padStart(4, "0")}.png`));
    writeFileSync(paths.at(-1), Buffer.from(taken[next].data, "base64"));
  }
  encodeClip(paths, join(root, file));
  const seconds = (taken.at(-1).at - taken[0].at) / 1000;
  console.log(`${file}  ${CLIP.width} x ${CLIP.height}, ${paths.length} frames at ${FPS} fps, from ${taken.length} taken (${(taken.length / seconds).toFixed(1)} a second)`);
}

/**
 * The page's clip, lossless: what stands still is the same in every frame, where a lossy one is drawn a little
 * differently from frame to frame and seems to flicker. Each frame lasts its share of the second in whole milliseconds
 * (33, 33, 34), and a frame that changes nothing only makes the one before it last longer.
 */
function encodeClip(frames, file) {
  const ms = (index) => Math.round((index * 1000) / FPS);
  execFileSync("img2webp", ["-loop", "0", "-min_size", "-lossless", ...frames.flatMap((frame, index) => ["-d", String(ms(index + 1) - ms(index)), frame]), "-o", file], { stdio: "ignore" });
}
/**
 * Puts a clip's frames together as a lossless animated WebP: it keeps every color of the rainbow and each frame's own
 * time, where a GIF has 256 colors a frame and was seven to ten times the size.
 */
function encode(frames, delay, file) {
  execFileSync("img2webp", ["-loop", "0", "-min_size", "-lossless", "-d", String(delay), ...frames, "-o", file], { stdio: "ignore" });
}

/** Shoots `#shot` of each page with a headless Chrome over its debugging protocol, at twice the size. */
/** Each part of the browser settings page, clicked open and cut out. */
async function shootParts(send, parts) {
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const size = (height) => send("Emulation.setDeviceMetricsOverride", { width: 1440, height, deviceScaleFactor: 0, mobile: false });
  const box = async (selector, text) => {
    const found = await run(`(() => {
      const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.offsetParent !== null && one.textContent.trim().startsWith(${JSON.stringify(text ?? "")}));
      if (!node) return null;
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    })()`);
    if (!found) throw new Error(`not on the page: ${selector} ${text ?? ""}`);
    return found;
  };
  const click = async (selector, text) => {
    const at = await box(selector, text);
    const mouse = { x: at.x + at.width / 2, y: at.y + at.height / 2, button: "left", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { ...mouse, type: "mouseMoved", button: "none" });
    await send("Input.dispatchMouseEvent", { ...mouse, type: "mousePressed", buttons: 1 });
    await send("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased", buttons: 0 });
    await wait(400);
  };
  // So tall that no list of the page scrolls.
  await size(4400);
  await wait(800);
  for (const { name, from, to = from, before = [], after = [], margin = 14 } of parts) {
    for (const [selector, text] of before) await click(selector, text);
    // Away from every choice, as one under the pointer is drawn with its hover; then past the notice of a saved change.
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2, button: "none" });
    await wait(6000);
    const first = await box(...from);
    const last = await box(...to);
    const clip = { x: Math.min(first.x, last.x) - margin, y: first.y - margin, width: Math.max(first.width, last.width) + 2 * margin, height: last.y + last.height - first.y + 2 * margin, scale: 1 };
    const { data } = await send("Page.captureScreenshot", { format: "png", clip });
    const file = `extensions/super-footer/images/page-${name}.png`;
    writeFileSync(join(root, file), Buffer.from(data, "base64"));
    console.log(`${file}  ${Math.round(clip.width)} x ${Math.round(clip.height)} (shot at 2x)`);
    for (const [selector, text] of after) await click(selector, text);
  }
}

/**
 * A diagram, still and lossless. A text too long for its shape or for the diagram, or a font that is missing, stops
 * here. Gives what writes the file, which takes seconds: once every diagram is shot, they are written beside each other.
 */
async function shootDiagram(send, file, folder) {
  const { result } = await send("Runtime.evaluate", { returnByValue: true, expression: `(() => {
    const shot = document.getElementById("shot");
    const { x, y, width, height } = shot.getBoundingClientRect();
    const edge = parseFloat(getComputedStyle(shot).paddingLeft) - 1;
    const shapes = new Set(shot.querySelectorAll(".card, .pill, .sticker, .part, .file"));
    // All but the circles behind the diagram, which its edge cuts, and what is not drawn.
    const drawn = [...shot.querySelectorAll(":not(.blob, style)")].filter((one) => one.getClientRects().length);
    const wide = drawn.filter((one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      return left < x + edge || right > x + width - edge || top < y + edge || bottom > y + height - edge
        || (shapes.has(one) && (one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight));
    });
    return { clip: { x, y, width, height: Math.ceil(height), scale: 1 }, wrong: [...wide.map((one) => one.textContent.trim()), ...[...document.fonts].filter((font) => font.status === "error").map((font) => "the font " + font.weight)] };
  })()` });
  const { clip, wrong } = result.value;
  if (wrong.length) throw new Error(`${file}: does not fit, or is missing: ${wrong.join("; ")}`);
  const { data } = await send("Page.captureScreenshot", { format: "png", clip });
  const shot = join(folder, `${basename(file)}.png`);
  writeFileSync(shot, Buffer.from(data, "base64"));
  return async () => {
    await promisify(execFile)("cwebp", ["-quiet", "-lossless", "-z", "9", shot, "-o", join(root, file)]);
    console.log(`${file}  ${clip.width} x ${clip.height} (shot at 2x)`);
  };
}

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
    const writes = [];
    for (const { html, serve, file, frames, width, delay, play, still, parts, diagram } of pages) {
      const url = serve ? await serve() : undefined;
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
      if (parts) {
        await shootParts(send, parts);
        continue;
      }
      mkdirSync(dirname(join(root, file)), { recursive: true });
      if (diagram) {
        writes.push(await shootDiagram(send, file, folder));
        continue;
      }
      // Each frame in the same window, only its lines changed and drawn, so nothing but the effects moves.
      const shots = join(folder, "frames", file.replace(/\W/g, "-"));
      mkdirSync(shots, { recursive: true });
      const paths = [];
      let clip;
      for (const [index, frame] of frames.entries()) {
        await send("Runtime.evaluate", { expression: `document.querySelector(".body").innerHTML = ${JSON.stringify(frame.html)}` });
        const painted = await send("Runtime.evaluate", { expression: `paintAll(${JSON.stringify(frame.lines)}, ${width})`, awaitPromise: true });
        if (painted.exceptionDetails) throw new Error(`not drawn: ${painted.exceptionDetails.exception?.description ?? painted.exceptionDetails.text}`);
        if (!clip) {
          const { result } = await send("Runtime.evaluate", { expression: "JSON.stringify(document.getElementById('shot').getBoundingClientRect())", returnByValue: true });
          const box = JSON.parse(result.value);
          clip = { x: box.x, y: box.y, width: Math.ceil(box.width), height: Math.ceil(box.height), scale: 1 };
        }
        const { data } = await send("Page.captureScreenshot", { format: "png", clip });
        paths.push(join(shots, `${String(index).padStart(4, "0")}.png`));
        writeFileSync(paths.at(-1), Buffer.from(data, "base64"));
      }
      if (!delay) {
        copyFileSync(paths[0], join(root, file));
        console.log(`${file}  ${clip.width} x ${clip.height} (shot at 2x)`);
        continue;
      }
      encode(paths, delay, join(root, file));
      if (still) copyFileSync(paths[0], join(root, still));
      console.log(`${file}  ${clip.width} x ${clip.height}, ${frames.length} frames of ${delay} ms (shot at 2x)${still ? `; first frame ${still}` : ""}`);
    }
    await Promise.all(writes.map((write) => write()));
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
  const [, name, target] = args.slice(child);
  const drawn = await PICTURES[name].draw();
  writeFileSync(target, JSON.stringify(drawn));
  process.exit(0);
}

const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : Object.keys(PICTURES);
const { temporarySync } = await import("../test/support/temporary.mjs");
const folder = temporarySync("readme-images-");
try {
  const pages = [];
  const servers = [];
  for (const name of only) {
    if (PICTURES[name].diagram) {
      if (!args.includes("--text")) pages.push({ file: PICTURES[name].file, html: diagramPage(PICTURES[name].diagram()), diagram: true });
      continue;
    }
    if (PICTURES[name].page) {
      if (args.includes("--text")) continue;
      const own = join(folder, name);
      mkdirSync(own, { recursive: true });
      // Served when its turn to be shot comes: a page server closes itself after a while with no page open.
      const serve = async () => { const served = await PICTURES[name].page(own); servers.push(served); return served.url; };
      pages.push({ file: PICTURES[name].file, serve, play: PICTURES[name].play, parts: PICTURES[name].parts });
      continue;
    }
    const home = join(folder, name);
    mkdirSync(home, { recursive: true });
    // Write the rendered frame data to a file so any terminal escape sequences or logs on stdout never corrupt it,
    // and clear host terminal/session env vars so screenshots stay deterministic across environments.
    const result = join(folder, `${name}.json`);
    const childEnv = { ...process.env, HOME: home, PI_CODING_AGENT_DIR: join(home, ".pi", "agent") };
    for (const key of ["TERM_PROGRAM", "TMUX", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY", "NO_COLOR", "PI_NOTIFY_SOUND_CMD", "PI_CODING_AGENT_SESSION_DIR"]) delete childEnv[key];
    execFileSync(process.execPath, ["--no-warnings", fileURLToPath(import.meta.url), "--draw", name, result], { cwd: root, env: childEnv, stdio: ["ignore", "ignore", "inherit"] });
    const drawn = JSON.parse(readFileSync(result, "utf8"));
    const groups = drawn.groups ?? drawn.frames[0];
    if (args.includes("--text")) {
      const plain = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b[\]_][^\x07]*\x07/g, "");
      console.log(`== ${name}`);
      for (const { label, lines } of groups) { if (label) console.log(`-- ${label}`); for (const line of lines) console.log(plain(line)); }
      continue;
    }
    const frames = (drawn.frames ?? [drawn.groups]).map((one) => ({ html: blocksOf(one), lines: linesOf(one) }));
    pages.push({ file: PICTURES[name].file, html: page({ title: PICTURES[name].title }), frames, width: drawn.width, delay: drawn.delay, still: PICTURES[name].still });
  }
  if (pages.length) await shoot(pages, folder);
  for (const served of servers) await served.close();
} finally {
  rmSync(folder, { recursive: true, force: true });
}
