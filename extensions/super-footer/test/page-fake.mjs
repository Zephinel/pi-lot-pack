// What a browser gives the settings page's scripts (`cells.js`, then `page.js`), for a VM context: canvases whose 2D
// context writes down each call, a font whose "0" is 0.6 of its size wide, a screen resolution the test sets, and the
// browser's callbacks (a frame, a change of resolution, the fonts loaded) only when the test calls them. No clock.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const PAGE = join(import.meta.dirname, "../web/page");

/** A 2D context that keeps every call with the state it was made in. */
function context2d(canvas) {
  const calls = [];
  const state = { fillStyle: "#000000", strokeStyle: "#000000", globalAlpha: 1, font: "10px sans-serif", lineWidth: 1, textBaseline: "alphabetic", textAlign: "start" };
  const record = (op) => (...args) => { calls.push({ op, args, ...state }); };
  const sizeOf = (font) => Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  const saved = [];
  return Object.assign(state, {
    canvas, calls,
    save() { saved.push({ ...state }); calls.push({ op: "save" }); },
    restore() { Object.assign(state, saved.pop()); calls.push({ op: "restore" }); },
    measureText(text) {
      const size = sizeOf(state.font);
      return { width: 0.6 * size * [...text].length, fontBoundingBoxAscent: 0.8 * size, fontBoundingBoxDescent: 0.2 * size };
    },
    ...Object.fromEntries(["fillRect", "clearRect", "fillText", "beginPath", "moveTo", "lineTo", "ellipse", "closePath", "fill", "stroke", "drawImage", "rect", "clip"].map((op) => [op, record(op)])),
  });
}

/** A canvas: its size set clears it, as a browser's does; what is drawn on it is in `calls`. */
function canvas() {
  const own = { className: "", attributes: {}, style: {}, setAttribute(key, value) { this.attributes[key] = value; } };
  let width = 300;
  let height = 150;
  const context = context2d(own);
  Object.defineProperties(own, {
    width: { get: () => width, set: (value) => { width = value; context.calls.push({ op: "reset" }); }, enumerable: true },
    height: { get: () => height, set: (value) => { height = value; context.calls.push({ op: "reset" }); }, enumerable: true },
    calls: { get: () => context.calls },
  });
  own.getContext = () => context;
  return own;
}

/** An element with what the drawing reads and writes: its children, its style's custom properties, its box. */
function element(tag = "span") {
  const node = {
    tag, children: [], dataset: {}, className: "", textContent: "", isConnected: true,
    style: { values: {}, setProperty(key, value) { this.values[key] = String(value); }, getPropertyValue(key) { return this.values[key] ?? ""; } },
    /** What `getComputedStyle` gives for it, over the defaults: a value or a function of its style. */
    computed: {},
    /** Its box on the screen, in CSS pixels. */
    rect: { left: 0, top: 0, width: 0, height: 0 },
    get firstChild() { return this.children[0]; },
    get childNodes() { return this.children; },
    append(...more) { this.children.push(...more); },
    prepend(...more) { this.children.unshift(...more); },
    replaceChildren(...more) { this.children = [...more]; },
    setAttribute(key, value) { this[`@${key}`] = value; },
    getBoundingClientRect() { const { left, top, width, height } = this.rect; return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height }; },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    /** The first node inside it with the class `.name`. */
    querySelector(selector) {
      const inside = (one) => { for (const child of one.children ?? []) { if ((child.className || "").split(" ").includes(selector.slice(1))) return child; const found = inside(child); if (found) return found; } return undefined; };
      return inside(this);
    },
    querySelectorAll: () => [], addEventListener() {}, contains: () => false, closest: () => null, scrollIntoView() {}, focus() {}, remove() {},
  };
  return node;
}

/**
 * The browser around the page. `dpr`: the screen's pixels in a CSS pixel. `flush()` runs the frame callbacks waiting;
 * `resolution(dpr)` moves the window to a screen of another resolution; `fontsLoaded()` says the fonts have come.
 */
export function fakeBrowser({ dpr = 1 } = {}) {
  const frames = [];
  const watched = [];
  let loaded;
  const fonts = { ready: new Promise((done) => { loaded = done; }) };
  const made = [];
  const browser = {
    dpr, canvases: made, frames, element, fonts,
    canvas: () => { const one = canvas(); made.push(one); return one; },
    flush() { while (frames.length) frames.splice(0).forEach((callback) => callback()); },
    resolution(next) {
      browser.dpr = next;
      for (const { query, listener } of [...watched]) if (query !== `(resolution: ${next}dppx)`) listener({ matches: false });
    },
    fontsLoaded: () => loaded(),
    watched,
  };
  const defaults = { fontSize: "14px", fontFamily: "Mono", lineHeight: "21px", color: "#c0caf5", paddingLeft: "0px", paddingTop: "0px", borderLeftWidth: "0px", borderTopWidth: "0px", boxShadow: "none" };
  browser.globals = {
    requestAnimationFrame: (callback) => { frames.push(callback); return frames.length; },
    matchMedia: (query) => ({
      matches: true,
      addEventListener: (_type, listener) => watched.push({ query, listener }),
      removeEventListener: (_type, listener) => { const at = watched.findIndex((one) => one.listener === listener); if (at >= 0) watched.splice(at, 1); },
    }),
    ResizeObserver: class { observe() {} },
    innerHeight: 900,
    getComputedStyle: (node) => ({ ...defaults, ...(typeof node?.computed === "function" ? node.computed() : node?.computed) }),
  };
  return browser;
}

/**
 * The page's scripts in a context of their own, with `globals` (what the test gives the page: its document, its
 * window, its state) and the browser's: what `globals` already has is kept. Returns the context and the browser.
 */
export function loadPage(globals, browser = fakeBrowser()) {
  for (const [key, value] of Object.entries(browser.globals)) if (!(key in globals)) globals[key] = value;
  Object.defineProperty(globals, "devicePixelRatio", { get: () => browser.dpr, configurable: true });
  const document = globals.document;
  const make = document.createElement;
  document.createElement = (tag, ...rest) => (tag === "canvas" ? browser.canvas() : make ? make.call(document, tag, ...rest) : element(tag));
  document.fonts ??= browser.fonts;
  const context = vm.createContext(globals);
  for (const file of ["cells.js", "drawer.js", "page.js"]) vm.runInContext(readFileSync(join(PAGE, file), "utf8"), context, { filename: file });
  return { context, browser };
}
