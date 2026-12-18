// The footer's cells drawn on a canvas, as a terminal draws them: for the settings page and for the README's pictures,
// which load this same file. A cell is a whole number of the screen's pixels wide and a line a whole number high, so two
// colors meet on a pixel's edge, never inside one. Fills are whole rectangles; the ends and joins of pills, the context
// bar's blocks and the shades of a fading end are drawn here as shapes, whatever font the browser has; letters are drawn
// one character at a time, each in the cells Pi counted for it.
"use strict";

globalThis.FooterCells = (() => {
  /** The Nerd Font characters of pill ends, arrows and joins (`linkOf` in `skins.ts`): each shape, and its other side where it has one. */
  const SHAPES = {
    "": "round-left", "": "round-right", "": "arrow-right", "": "arrow-left", "": "thin-left", "": "thin-right",
    "": "slant-up", "": "slant-up mirror", "": "slant-down", "": "slant-down mirror", "": "flame",
    "": "pixel", "": "wave", "": "honeycomb",
  };
  /** The context bar's blocks: a full cell, and one filled 1/8 to 7/8 from the left. */
  const BLOCKS = { "█": 8, "▉": 7, "▊": 6, "▋": 5, "▌": 4, "▍": 3, "▎": 2, "▏": 1 };
  /** The shades a fading end is made of, as the share of the cell its color covers. */
  const SHADES = { "░": 0.25, "▒": 0.5, "▓": 0.75 };
  /**
   * A shade on a fill (the context bar's empty cells in a block) is dots of its color, as a terminal draws it: which
   * dots of each two by two are lit, rows first.
   */
  const DOTS = { "░": [[1, 0], [0, 0]], "▒": [[1, 0], [0, 1]], "▓": [[0, 1], [1, 1]] };
  /**
   * Each shape with straight sides, as one or more polygons in its cell's own measure: across from the left edge, down
   * from the top, a cell or a line being 1. The ones a cell wide have a side the shape shares with the fill it comes
   * from on the cell's edge; the wide ones, below, are as the font has them.
   */
  const POLYGONS = {
    "arrow-right": [[[0, 0], [1, 0.5], [0, 1]]],
    "arrow-left": [[[1, 0], [1, 1], [0, 0.5]]],
    "slant-up": [[[0, 0], [1, 0], [0, 1]]],
    "slant-down": [[[0, 0], [1, 1], [0, 1]]],
    /*
     * Flame, pixel, wave and honeycomb as the Nerd Font has them (read from Maple Mono NF, its curves cut into straight
     * lines a fraction of a pixel off): two cells wide, reaching into the next one, as a terminal draws them. A hole
     * goes round the other way.
     */
    flame: [[[1.615,0.602],[1.315,0.682],[1.212,0.692],[1.123,0.689],[0.903,0.635],[0.837,0.633],[0.695,0.686],[0.787,0.746],[0.904,0.772],[1.045,0.759],[0.912,0.79],[0.726,0.799],[0.502,0.75],[0.383,0.752],[0.282,0.805],[0.262,0.859],[0.36,0.842],[0.627,0.892],[0.451,0.919],[0.282,0.921],[0.079,0.996],[-0.05,1],[-0.05,0.002],[0.043,0.006],[0.1,0.042],[0.163,0.057],[0.243,0.049],[0.38,0.003],[0.542,0.009],[0.465,0.019],[0.361,0.086],[0.232,0.134],[0.224,0.151],[0.232,0.16],[0.283,0.18],[0.41,0.159],[0.556,0.098],[0.652,0.073],[0.882,0.102],[0.962,0.095],[1.04,0.07],[0.937,0.113],[0.759,0.156],[0.713,0.182],[0.702,0.21],[0.715,0.234],[0.767,0.262],[0.82,0.273],[0.945,0.265],[1.14,0.206],[1.295,0.182],[1.511,0.198],[1.809,0.275],[1.905,0.278],[1.998,0.259],[1.938,0.285],[1.834,0.305],[1.511,0.295],[1.363,0.31],[1.105,0.394],[1.208,0.426],[1.413,0.436],[1.258,0.468],[1.028,0.484],[0.915,0.537],[0.987,0.542],[1.153,0.606],[1.27,0.63],[1.39,0.629]]],
    pixel: [[[0.785,0.027],[0.785,0.089],[0.923,0.089],[0.923,0.027]],[[0.772,0.015],[0.948,0.016],[0.949,0.099],[0.762,0.101],[0.758,0.02]],[[1.698,0.023],[1.698,0.094],[1.857,0.094],[1.857,0.023]],[[1.695,0.019],[1.863,0.019],[1.863,0.097],[1.69,0.097]],[[1.242,0.02],[1.407,0.02],[1.407,0.096],[1.242,0.096]],[[1.003,0.02],[1.17,0.02],[1.17,0.096],[1.003,0.096]],[[0.523,0.02],[0.688,0.02],[0.688,0.096],[0.523,0.096]],[[0.283,0.02],[0.447,0.02],[0.447,0.096],[0.283,0.096]],[[0.03,0.02],[0.195,0.02],[0.195,0.096],[0.03,0.096]],[[0.78,0.909],[0.78,0.981],[0.935,0.981],[0.935,0.909]],[[0.775,0.905],[0.943,0.905],[0.945,0.984],[0.774,0.985]],[[0.283,0.908],[0.447,0.908],[0.447,0.983],[0.283,0.983]],[[0.03,0.908],[0.195,0.908],[0.195,0.983],[0.03,0.983]],[[1.698,0.127],[1.698,0.198],[1.857,0.198],[1.857,0.127]],[[1.695,0.123],[1.863,0.123],[1.863,0.202],[1.691,0.202]],[[1.47,0.605],[1.47,0.677],[1.627,0.677],[1.627,0.605]],[[1.467,0.602],[1.635,0.602],[1.635,0.679],[1.463,0.68]],[[1.242,0.125],[1.407,0.125],[1.407,0.201],[1.242,0.201]],[[1.245,0.413],[1.245,0.484],[1.4,0.484],[1.4,0.413]],[[1.242,0.408],[1.408,0.408],[1.41,0.486],[1.238,0.487]],[[1.245,0.706],[1.245,0.778],[1.4,0.778],[1.4,0.706]],[[1.242,0.702],[1.408,0.702],[1.41,0.78],[1.238,0.781]],[[1.022,0.231],[1.022,0.29],[1.152,0.29],[1.152,0.231]],[[1.003,0.214],[1.183,0.216],[1.186,0.301],[0.99,0.304],[0.985,0.223]],[[1.022,0.323],[1.022,0.383],[1.152,0.383],[1.152,0.323]],[[1.003,0.308],[1.183,0.309],[1.186,0.395],[0.99,0.397],[0.985,0.315]],[[1.003,0.411],[1.17,0.411],[1.17,0.486],[1.003,0.486]],[[1.003,0.506],[1.17,0.506],[1.17,0.58],[1.003,0.58]],[[1.022,0.611],[1.022,0.67],[1.152,0.67],[1.152,0.611]],[[1.003,0.595],[1.183,0.597],[1.186,0.682],[0.99,0.684],[0.985,0.603]],[[0.775,0.125],[0.942,0.125],[0.942,0.201],[0.775,0.201]],[[0.775,0.223],[0.942,0.223],[0.942,0.298],[0.775,0.298]],[[0.797,0.421],[0.797,0.476],[0.917,0.476],[0.917,0.421]],[[0.775,0.4],[0.953,0.402],[0.963,0.409],[0.963,0.487],[0.946,0.496],[0.763,0.494],[0.753,0.486],[0.753,0.411]],[[0.775,0.506],[0.942,0.506],[0.942,0.58],[0.775,0.58]],[[0.78,0.706],[0.78,0.778],[0.935,0.778],[0.935,0.706]],[[0.775,0.702],[0.943,0.702],[0.945,0.78],[0.772,0.781]],[[0.523,0.125],[0.688,0.125],[0.688,0.201],[0.523,0.201]],[[0.523,0.223],[0.688,0.223],[0.688,0.298],[0.523,0.298]],[[0.523,0.805],[0.688,0.805],[0.688,0.881],[0.523,0.881]],[[0.523,0.315],[0.688,0.315],[0.688,0.391],[0.523,0.391]],[[0.523,0.411],[0.688,0.411],[0.688,0.486],[0.523,0.486]],[[0.523,0.506],[0.688,0.506],[0.688,0.58],[0.523,0.58]],[[0.523,0.705],[0.688,0.705],[0.688,0.78],[0.523,0.78]],[[0.283,0.125],[0.447,0.125],[0.447,0.201],[0.283,0.201]],[[0.283,0.223],[0.447,0.223],[0.447,0.298],[0.283,0.298]],[[0.283,0.805],[0.447,0.805],[0.447,0.881],[0.283,0.881]],[[0.283,0.315],[0.447,0.315],[0.447,0.391],[0.283,0.391]],[[0.283,0.411],[0.447,0.411],[0.447,0.486],[0.283,0.486]],[[0.283,0.506],[0.447,0.506],[0.447,0.58],[0.283,0.58]],[[0.283,0.603],[0.447,0.603],[0.447,0.678],[0.283,0.678]],[[0.283,0.705],[0.447,0.705],[0.447,0.78],[0.283,0.78]],[[0.03,0.125],[0.195,0.125],[0.195,0.201],[0.03,0.201]],[[0.03,0.223],[0.195,0.223],[0.195,0.298],[0.03,0.298]],[[0.03,0.805],[0.195,0.805],[0.195,0.881],[0.03,0.881]],[[0.03,0.315],[0.195,0.315],[0.195,0.391],[0.03,0.391]],[[0.03,0.411],[0.195,0.411],[0.195,0.486],[0.03,0.486]],[[0.03,0.506],[0.195,0.506],[0.195,0.58],[0.03,0.58]],[[0.03,0.603],[0.195,0.603],[0.195,0.678],[0.03,0.678]],[[0.03,0.705],[0.195,0.705],[0.195,0.78],[0.03,0.78]]],
    wave: [[[-0.048,1],[-0.05,0],[0.165,0],[0.653,0.046],[0.643,0.057],[0.556,0.067],[0.186,0.085],[0.618,0.112],[0.752,0.105],[0.782,0.116],[1.365,0.15],[1.353,0.165],[1.3,0.17],[0.98,0.177],[0.831,0.193],[0.658,0.186],[0.253,0.218],[0.252,0.227],[0.278,0.232],[1.032,0.284],[1.08,0.297],[0.778,0.328],[0.522,0.334],[0.347,0.362],[0.315,0.383],[0.379,0.427],[0.713,0.45],[0.414,0.476],[0.749,0.488],[0.918,0.508],[0.398,0.561],[0.71,0.562],[1.197,0.584],[1.39,0.605],[1.692,0.602],[1.998,0.619],[1.961,0.631],[1.21,0.648],[0.551,0.681],[0.417,0.699],[0.359,0.719],[0.448,0.733],[0.863,0.758],[0.332,0.805],[0.861,0.828],[1.018,0.839],[1.038,0.853],[0.595,0.869],[0.568,0.872],[0.583,0.881],[0.569,0.891],[0.215,0.914],[0.195,0.919],[0.204,0.923],[0.535,0.954],[0.547,0.961],[0.541,0.968]]],
    honeycomb: [[[1.867,0.508],[1.607,0.712],[1.085,0.712],[0.825,0.508],[1.085,0.302],[1.607,0.302]],[[0.76,0.8],[0.498,1],[-0.02,1],[-0.02,0.595],[0.498,0.595]],[[0.76,0.198],[0.498,0.405],[-0.02,0.405],[-0.02,0],[0.498,0]]],
  };

  let measuring;
  const measurer = () => (measuring ??= document.createElement("canvas").getContext("2d"));
  const lengthOf = (value) => parseFloat(value) || 0;

  /**
   * The one measure of a drawing's cells: its font's width of a "0" and its line's height, each made a whole number of
   * the screen's pixels. Column i starts at i cells, so no column drifts from the next.
   */
  function quantize(element) {
    const style = getComputedStyle(element);
    const dpr = globalThis.devicePixelRatio || 1;
    const size = lengthOf(style.fontSize) || 16;
    const family = style.fontFamily || "monospace";
    const line = lengthOf(style.lineHeight) || size * 1.2;
    const context = measurer();
    context.font = `${size}px ${family}`;
    const zero = context.measureText("0");
    const cellDev = Math.max(1, Math.round(zero.width * dpr));
    const lineDev = Math.max(1, Math.round(line * dpr));
    const ascent = zero.fontBoundingBoxAscent ?? size * 0.8;
    const descent = zero.fontBoundingBoxDescent ?? size * 0.2;
    return { dpr, size, family, color: style.color, advance: zero.width, ascent, descent, cellDev, lineDev, cell: cellDev / dpr, line: lineDev / dpr };
  }

  /** What each drawing holds: its canvas, and the runs it draws. */
  const OWN = Symbol("cells");
  /** Drawings on the page, and those to draw at the next frame. */
  const live = new Set();
  const waiting = new Set();
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(flush); };
  const connected = (node) => node.isConnected !== false;

  /** A drawing's canvas: made once, kept while its runs change. */
  function canvasOf(container) {
    if (!container[OWN]) {
      const canvas = document.createElement("canvas");
      canvas.className = "footer-cells";
      canvas.setAttribute("aria-hidden", "true");
      container[OWN] = { canvas, runs: [], options: {} };
    }
    return container[OWN].canvas;
  }

  /**
   * Draws `runs` in `container`, on its canvas, at the next frame. `options.alpha`: how opaque each run is, or each of
   * its colors (`{ fg, bg }`: a joint, whose two colors are two modules'), drawn as its colors mixed with
   * `options.ground`, the color the canvas stands on, which it must then give. `options.color`: the letters' color where
   * a run has none (else the container's).
   */
  function paint(container, runs, options = {}) {
    const faded = (options.alpha || []).some((strength) => [strength.fg ?? strength, strength.bg ?? strength].some((one) => one < 1));
    if (faded && !options.ground) throw new Error("a faded run needs the ground it is mixed with");
    const canvas = canvasOf(container);
    if (container.firstChild !== canvas) container.prepend(canvas);
    Object.assign(container[OWN], { runs, options });
    live.add(container);
    waiting.add(container);
    schedule();
  }

  /** Every drawing again: its cells measured anew (another scale, another screen, the font come). */
  function repaintAll() {
    for (const container of live) waiting.add(container);
    schedule();
  }

  function flush() {
    frame = 0;
    for (const container of waiting) if (connected(container)) draw(container);
    waiting.clear();
    for (const container of live) if (!connected(container)) live.delete(container);
  }

  /** A color as red, green and blue from 0 to 255: `#rgb`, `#rrggbb` or `rgb()`. */
  function channels(color) {
    const text = String(color).trim();
    const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(text);
    if (short) return short.slice(1).map((one) => parseInt(one + one, 16));
    const long = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(text);
    if (long) return long.slice(1).map((one) => parseInt(one, 16));
    const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
    if (rgb) return rgb.slice(1).map(Number);
    throw new Error(`not a color: ${text}`);
  }

  /**
   * `color` at `strength` over `ground`, as one opaque color: what the screen shows where the one is laid on the other.
   * A terminal's cell has one color, so a faded run is these colors, and whatever is drawn over it covers it.
   */
  function mix(color, ground, strength) {
    const over = channels(color);
    const under = channels(ground);
    const hex = over.map((value, at) => Math.round(strength * value + (1 - strength) * under[at]).toString(16).padStart(2, "0")).join("");
    return `#${hex}`;
  }

  function draw(container) {
    const own = container[OWN];
    const { canvas, runs, options } = own;
    const cells = quantize(container);
    container.style.setProperty("--cell", `${cells.cell}px`);
    container.style.setProperty("--row-height", `${cells.line}px`);
    // One cell more on every side, for a round end that reaches out of the first or the last cell.
    const margin = cells.cellDev;
    const columns = runs.reduce((sum, run) => sum + (run.w || 0), 0);
    const width = (columns + 2) * cells.cellDev;
    const height = cells.lineDev + 2 * margin;
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / cells.dpr}px`;
    canvas.style.height = `${height / cells.dpr}px`;
    // A cell up and to the left of the drawing's content, placed by `left` and `top` only: the browser paints a canvas
    // laid out so on whole pixels of the screen, wherever its box falls; a transform would move it off them again.
    const style = getComputedStyle(container);
    canvas.style.left = `${lengthOf(style.paddingLeft) - margin / cells.dpr}px`;
    canvas.style.top = `${lengthOf(style.paddingTop) - margin / cells.dpr}px`;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, width, height);
    const color = options.color || cells.color || "#ffffff";
    const alpha = options.alpha || [];
    let column = 0;
    const placed = runs.map((run, at) => {
      const start = column;
      column += run.w || 0;
      const strength = alpha[at] ?? 1;
      const [ink, fill] = [strength.fg ?? strength, strength.bg ?? strength];
      if (ink >= 1 && fill >= 1) return { run, start };
      const fg = ink < 1 ? mix(run.fg || color, options.ground, ink) : run.fg;
      const bg = run.bg && fill < 1 ? mix(run.bg, options.ground, fill) : run.bg;
      return { run: { ...run, ...(fg ? { fg } : {}), ...(bg ? { bg } : {}) }, start };
    });
    drawLine(context, placed, cells, margin, color);
  }

  /**
   * Dots one CSS pixel square, on a grid the whole canvas shares: cells side by side continue it without a seam, and a
   * dot a cell's edge cuts is its part in each.
   */
  function drawDots(context, dots, x, top, cellDev, lineDev, dpr) {
    const dot = Math.max(1, Math.round(dpr));
    for (let row = Math.floor(top / dot); row * dot < top + lineDev; row += 1) {
      for (let column = Math.floor(x / dot); column * dot < x + cellDev; column += 1) {
        if (!dots[row % 2][column % 2]) continue;
        const left = Math.max(x, column * dot);
        const up = Math.max(top, row * dot);
        context.fillRect(left, up, Math.min(x + cellDev, (column + 1) * dot) - left, Math.min(top + lineDev, (row + 1) * dot) - up);
      }
    }
  }

  /**
   * A line's runs, as a terminal draws its cells: every fill, then every shape, then the letters. A shape that reaches
   * out of its cell is over the fill there and under the letter, whichever run they are of.
   */
  function drawLine(context, placed, cells, margin, color) {
    const { cellDev, lineDev, dpr } = cells;
    const top = margin;
    const size = cells.size * dpr;
    const fontOf = (run) => `${run.italic ? "italic " : ""}${run.bold ? "bold " : ""}${size}px ${cells.family}`;
    for (const { run, start } of placed) {
      if (!run.bg) continue;
      const [from, to] = [margin + start * cellDev, margin + (start + (run.w || 0)) * cellDev];
      context.fillStyle = run.bg;
      context.fillRect(from, top, to - from, lineDev);
    }
    const cellsOf = (run, start) => {
      let column = start;
      return (run.clusters || []).map(({ text, cells: wide }) => { const x = margin + column * cellDev; column += wide; return { text, x }; });
    };
    for (const { run, start } of placed) {
      const ink = run.fg || color;
      for (const { text, x } of cellsOf(run, start)) {
        const shape = SHAPES[text];
        if (shape) drawShape(context, shape, x, top, cellDev, lineDev, ink, dpr);
      }
    }
    const baseline = top + Math.round((lineDev - (cells.ascent + cells.descent) * dpr) / 2 + cells.ascent * dpr);
    for (const { run, start } of placed) {
      const ink = run.fg || color;
      context.fillStyle = ink;
      for (const { text, x } of cellsOf(run, start)) {
        const eighths = BLOCKS[text];
        const share = SHADES[text];
        if (SHAPES[text]) continue;
        if (eighths) context.fillRect(x, top, Math.round((cellDev * eighths) / 8), lineDev);
        else if (share && run.bg) drawDots(context, DOTS[text], x, top, cellDev, lineDev, dpr);
        else if (share) { context.globalAlpha = share; context.fillRect(x, top, cellDev, lineDev); context.globalAlpha = 1; }
        else if (text.trim()) {
          context.font = fontOf(run);
          context.textBaseline = "alphabetic";
          context.textAlign = "left";
          context.fillText(text, x, baseline);
        }
      }
      if (run.underline) {
        const thick = Math.max(1, Math.round(dpr));
        context.fillRect(margin + start * cellDev, Math.min(top + lineDev - thick, baseline + thick), (run.w || 0) * cellDev, thick);
      }
    }
  }

  /** A shape, from left to right across. */
  function drawShape(context, kind, x, top, cellDev, lineDev, ink, dpr) {
    const [name, mirror] = kind.split(" ");
    context.fillStyle = ink;
    context.beginPath();
    if (name.startsWith("round") || name.startsWith("thin")) {
      // Half a circle as high as the line, its flat side on the edge toward the module, reaching out of its cell away
      // from it as far as it needs.
      const toLeft = name.endsWith("left");
      const edge = toLeft ? x + cellDev : x;
      const radius = lineDev / 2;
      const across = Math.max(radius, cellDev);
      if (name.startsWith("thin")) {
        const thick = Math.max(1, Math.round(dpr));
        context.ellipse(edge, top + radius, across - thick / 2, radius - thick / 2, 0, -Math.PI / 2, Math.PI / 2, toLeft);
        context.strokeStyle = ink;
        context.lineWidth = thick;
        context.stroke();
      } else {
        context.moveTo(edge, top);
        context.ellipse(edge, top + radius, across, radius, 0, -Math.PI / 2, Math.PI / 2, toLeft);
        context.closePath();
        context.fill();
      }
    } else {
      for (const polygon of POLYGONS[name]) {
        polygon.forEach(([across, down], at) => {
          const px = x + Math.round((mirror ? 1 - across : across) * cellDev);
          const py = top + Math.round(down * lineDev);
          if (at === 0) context.moveTo(px, py); else context.lineTo(px, py);
        });
        context.closePath();
      }
      context.fill();
    }
  }

  return { SHAPES, BLOCKS, SHADES, DOTS, quantize, mix, paint, repaintAll, canvasOf };
})();
