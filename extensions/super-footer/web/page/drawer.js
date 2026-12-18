// Parts for a choice that has more to set: a drawer that opens under a tile, and in it color swatches and sliders. They
// know nothing of what they set: the page gives the words, the colors and what to do, and gets back what was picked.
// All in solid colors, side by side where a color changes: a kind of drawing the page has not done before, such as a
// rounded box with a gradient, makes the browser stop and get ready for it, up to half a second, as the drawer opens.
"use strict";

const PageParts = (() => {
  const make = (tag, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  };
  const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  /**
   * A part that folds to nothing and back (`.fold` in page.css). Folded, it is out of reach of the pointer, the keyboard
   * and a screen reader at once, whether or not it is seen to move.
   */
  function fold(className) {
    const node = make("div", `fold ${className}`);
    const body = make("div", "fold-body");
    node.append(body);
    let opened;
    const open = (on) => {
      if (on === opened) return;
      opened = on;
      node.className = on ? `fold ${className} open` : `fold ${className}`;
      node.inert = !on;
    };
    open(false);
    return { node, body, open, isOpen: () => opened };
  }

  /** How many bands a strip has: so many that one cannot be told from the next. */
  const BANDS = 201;
  /**
   * A strip that goes through colors from end to end, filling the box it is in (`.bands` in page.css), in bands of one
   * color each. `set(colors)`: the colors along it, evenly apart. `count`: fewer bands where they can be seen through, as
   * the browser draws one thinner than a pixel a whole pixel wide, over the next.
   */
  function strip(className, count = BANDS) {
    const node = make("div", className ? `bands ${className}` : "bands");
    const bands = Array.from({ length: count }, () => make("span"));
    node.append(...bands);
    return {
      node,
      set(colors) {
        bands.forEach((band, n) => {
          const place = (n / (count - 1)) * (colors.length - 1);
          const at = Math.min(Math.floor(place), colors.length - 2);
          band.style.background = `color-mix(in srgb, ${colors[at]}, ${colors[at + 1]} ${(place - at) * 100}%)`;
        });
      },
    };
  }

  /** Where what can be seen around `node` ends: the foot of the window, or of the frame it scrolls in. */
  function footOf(node) {
    let foot = innerHeight;
    for (let one = node.parentElement; one; one = one.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(one).overflowY)) foot = Math.min(foot, one.getBoundingClientRect().bottom);
    }
    return foot;
  }

  /**
   * A tile with a drawer: `cell` holds the tile and, over its lower right corner, the button that opens the drawer;
   * `node` is the drawer, to stand after the cell in the tiles' grid, which it crosses from side to side. Both are kept
   * while the tile in the cell is made anew (`tile`), so that nothing in the drawer loses the focus or a drag.
   */
  function drawer(id) {
    const part = fold("drawer");
    const card = make("div", "drawer-card");
    card.id = id;
    card.setAttribute("role", "group");
    part.body.append(card);
    const cell = make("div", "tile-cell");
    const button = make("button", "drawer-toggle");
    button.type = "button";
    button.setAttribute("aria-controls", id);
    button.append(make("span", "chevron"));
    let words = { open: "", close: "" };
    let held;
    const show = (on) => {
      part.open(on);
      button.setAttribute("aria-expanded", String(on));
      button.setAttribute("aria-label", on ? words.close : words.open);
      button.dataset.tip = on ? words.close : words.open;
    };
    button.onclick = () => {
      show(!part.isOpen());
      // Opened near the foot of what scrolls, it would grow out of sight: its tile goes up to make room. The card has its
      // whole height from the start, however far the fold is.
      if (part.isOpen() && card.getBoundingClientRect().bottom > footOf(cell)) {
        cell.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    };
    show(false);
    return {
      cell, node: part.node, card, button, show, isOpen: part.isOpen,
      /** The tile in the cell, made anew; `offered`: whether there is something to set now. With nothing, it closes. */
      tile(node, offered, said) {
        words = said;
        if (held) cell.replaceChild(node, held); else cell.append(node, button);
        held = node;
        button.hidden = !offered;
        card.setAttribute("aria-label", said.name);
        show(offered && part.isOpen());
      },
    };
  }

  /** Color swatches, one of them chosen: each kept, and given its color and state anew by `set`. */
  function swatches(names) {
    const node = make("div", "swatch-picks");
    node.setAttribute("role", "radiogroup");
    const picks = names.map((name, at) => {
      const pick = make("button", "swatch-pick");
      pick.type = "button";
      pick.setAttribute("role", "radio");
      pick.style.setProperty("--at", String(at));
      const dot = make("span", "swatch-dot");
      const half = make("span", "swatch-half");
      pick.append(half, dot);
      node.append(pick);
      return { name, pick, half, dot };
    });
    return {
      node,
      /** `colors`: each one's `fill`, the `half` of it in another color if there is one, and its `ink`, what is drawn on it. `wire(pick, name, chosen)`: what a pick does. */
      set({ label, labels, colors, chosen, wire }) {
        node.setAttribute("aria-label", label);
        for (const { name, pick, half, dot } of picks) {
          pick.style.background = colors[name].fill;
          half.hidden = !colors[name].half;
          half.style.background = colors[name].half ?? "";
          dot.style.background = colors[name].ink;
          pick.setAttribute("aria-label", labels[name]);
          pick.dataset.tip = labels[name];
          pick.setAttribute("aria-checked", String(name === chosen));
          wire(pick, name, name === chosen);
        }
      },
    };
  }

  /** How near 0 a drag lands on 0, in steps of a slider: the place to come back to. */
  const TO_ZERO = 4;
  /** How long after the last key a value is saved. */
  const KEYS_REST = 500;

  /**
   * A slider that the pointer drags and the keys move. `onMove(value)` with each new value; `onSave(value)` once, when it
   * is let go, the keys rest or the focus leaves, and says whether it was saved; `onCancel()` when a drag is taken away or
   * comes back to where it began. From the first move until the answer the slider is the person's: what `set` brings
   * meanwhile is shown after it.
   */
  function slider({ onMove, onSave, onCancel }) {
    const part = fold("slider");
    const head = make("div", "slider-head");
    const name = make("span", "slider-name");
    const said = make("span", "slider-value");
    const track = make("div", "slider-track");
    const bar = make("div", "slider-bar");
    const zero = make("span", "slider-zero");
    const thumb = make("span", "slider-thumb");
    track.setAttribute("role", "slider");
    track.tabIndex = 0;
    const along = strip();
    bar.append(along.node, zero);
    track.append(bar, thumb);
    head.append(name, said);
    part.body.append(head, track);

    let now = { least: 0, most: 0, value: 0 }; // As last given.
    let next; // What `set` brought while the slider was the person's.
    let value = 0;
    let mine; // The move going on: one object from its first step until its answer, or undefined.
    let timer;
    const share = (one) => (now.most > now.least ? (one - now.least) / (now.most - now.least) : 0);
    const draw = () => {
      track.style.setProperty("--part", String(share(value)));
      const text = value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0";
      write(said, text);
      track.setAttribute("aria-valuenow", String(value));
      track.setAttribute("aria-valuetext", text);
    };
    const apply = (given) => {
      now = given;
      value = given.value;
      part.open(given.most > given.least);
      write(name, given.label);
      track.setAttribute("aria-label", given.label);
      track.setAttribute("aria-valuemin", String(given.least));
      track.setAttribute("aria-valuemax", String(given.most));
      along.set(given.colors);
      // The mark at 0 only where there is something on both its sides.
      zero.hidden = given.least === 0 || given.most === 0;
      zero.style.left = `${share(0) * 100}%`;
      draw();
    };
    const settle = () => { mine = undefined; track.classList.remove("held"); if (next) { const given = next; next = undefined; apply(given); } else if (value !== now.value) { value = now.value; draw(); } };
    const move = (to) => {
      const fit = Math.max(now.least, Math.min(now.most, Math.round(to)));
      if (fit === value) return;
      value = fit;
      draw();
      onMove(value);
    };
    const cancel = () => { if (!mine) return; clearTimeout(timer); settle(); onCancel(); };
    const save = async () => {
      const own = mine;
      if (!own || own.sent) return;
      clearTimeout(timer);
      if (value === now.value) return cancel();
      own.sent = true;
      track.classList.remove("held");
      // From here the value is the one sent: a move made before the answer is measured against it.
      const sent = value;
      const was = now.value;
      now = { ...now, value: sent };
      const saved = await onSave(sent);
      if (!saved && now.value === sent) now = { ...now, value: was };
      // Saved, it stays where it is when what came meanwhile is from before it; another value is a later change, made
      // elsewhere. Moved again: that move has its own end.
      if (mine === own) { if (saved && next && next.value === was) next = { ...next, value: sent }; settle(); }
    };
    const begin = () => { if (!mine || mine.sent) mine = {}; return mine; };

    const valueAt = (event) => {
      const box = bar.getBoundingClientRect();
      const to = now.least + Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * (now.most - now.least);
      return Math.abs(to) <= TO_ZERO ? 0 : to;
    };
    track.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      clearTimeout(timer);
      begin().pointer = event.pointerId;
      track.focus({ preventScroll: true });
      track.classList.add("held");
      track.setPointerCapture(event.pointerId);
      move(valueAt(event));
    });
    track.addEventListener("pointermove", (event) => { if (mine && !mine.sent && mine.pointer === event.pointerId) move(valueAt(event)); });
    track.addEventListener("pointerup", (event) => { if (mine && mine.pointer === event.pointerId) return save(); });
    track.addEventListener("pointercancel", (event) => { if (mine && !mine.sent && mine.pointer === event.pointerId) cancel(); });
    track.addEventListener("keydown", (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const to = { ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1, ArrowUp: value + 1, PageDown: value - 10, PageUp: value + 10, Home: now.least, End: now.most }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      if (mine && mine.pointer !== undefined && !mine.sent) return;
      begin();
      move(to);
      clearTimeout(timer);
      timer = setTimeout(save, KEYS_REST);
    });
    track.addEventListener("blur", () => { if (mine && mine.pointer === undefined) return save(); });
    return {
      node: part.node, track,
      /** `{ label, least, most, value, colors }`, the colors from one end to the other: with no room between least and most it folds away. */
      set(given) { if (mine) next = given; else apply(given); },
    };
  }

  return { drawer, fold, strip, swatches, slider };
})();
