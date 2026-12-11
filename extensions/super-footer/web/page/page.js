// Super Footer's browser page. It draws nothing of the footer itself: Pi sends the footer as runs of text with
// their colors, drawn by the same code as in the terminal, and this page places them. Every word comes from Pi too.
// Each change is sent to Pi at once and saved there; Pi then sends the page again.
"use strict";

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

let S; // The last state Pi sent.
let W; // Its words.
let open; // The module chosen: the side panel shows its choices in place of Style.
let dragging; // A drag in progress.

/* ---------- Talking to Pi ---------- */

/** This page's name for itself: the server keeps each page's change to take back and look apart. */
const PAGE = [...crypto.getRandomValues(new Uint8Array(18))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const events = new EventSource(`events?page=${PAGE}`);
// The server forgets a page whose connection ended: after it comes back, what the page looked at is gone with it.
events.addEventListener("open", () => { endLookHere(); });
let lostTimer;
events.addEventListener("state", (event) => { clearTimeout(lostTimer); $("lost").hidden = true; const frame = S && S.frame; S = JSON.parse(event.data); S.frame = frame || { rows: [], hidden: [] }; W = S.words; render(); });
/**
 * A frame of the footer as saved comes without `seq`, one of a change looked at with the `seq` of that look: the
 * saved one is kept, for Not shown and for when the look ends; one of another look is old, and dropped.
 */
events.addEventListener("frame", (event) => {
  if (!S) return;
  const frame = JSON.parse(event.data);
  if (frame.seq === undefined) {
    savedFrame = frame;
    if (looking && looking.shown) { drawTray(); return; }
  } else {
    if (!looking || frame.seq !== looking.seq) return;
    looking.shown = true;
    drawPreviewing();
  }
  S.frame = frame;
  drawFrame();
});
events.addEventListener("closed", () => { events.close(); showLost(W ? W.closed : ""); });
events.addEventListener("error", () => { clearTimeout(lostTimer); lostTimer = setTimeout(() => { if (events.readyState !== EventSource.OPEN && W) showLost(events.readyState === EventSource.CLOSED ? W.closed : W.lost); }, 4000); });

/** Pi gone or the page closed: a line at the top, the page still there to read. */
function showLost(text) { $("lost").textContent = text; $("lost").hidden = false; endLookHere(); }
/** The footer as last sent, drawn again. */
function drawFrame() { drawGround(); drawBorder(); drawContrast(); if (!dragging) drawRows(); }

/**
 * A change sent to Pi. Each failure says only what is known: not reached, not taken, or not read.
 * `said`: what a notice says once it is saved, with Undo beside it.
 */
async function act(body, said) {
  let response;
  try { response = await fetch("act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: PAGE, action: body }) }); } catch { toast(W.lost); return false; }
  if (!response.ok) { toast(W.notTaken); return false; }
  let result;
  try { result = await response.json(); } catch { result = undefined; }
  if (!result || typeof result !== "object" || typeof result.ok !== "boolean") { toast(W.unreadAnswer); return false; }
  // Undo beside a notice only for a change that can be taken back, and naming it (`undo`); a change with no notice of
  // its own takes away the Undo of one before it, which it is no longer about.
  if (result.ok) { flashSaved(); if (said) toast(said, result.undo); else if (result.changed) hideUndoToast(); } else toast(result.why || W.notTaken);
  return result.ok;
}

/* ---------- Looking before choosing ---------- */

/**
 * The choice the pointer is on: Pi draws this page's footer with it, and saves nothing; with none, the
 * footer is as saved again. A click on it saves it, as any choice.
 */
// One place changes what is looked at: `setLook`. Each look has a number, `seq`, that Pi keeps
// with it and sends back on its frames; a reply or a frame of an earlier look is old, whatever order they come in.
let looking; // { key, name, seq, accepted, shown }
let lookSeq = 0;
let savedFrame; // The last frame of the footer as saved.
/** The choices that can be looked at, by their action's key, and where they are: the presets, or the side panel. */
const lookables = new Map();
function setLook(next) {
  const key = next ? JSON.stringify(next.action) : undefined;
  if ((looking && looking.key) === key) return;
  lookSeq += 1;
  const seq = lookSeq;
  looking = next ? { key, name: next.name, seq, accepted: false, shown: false } : undefined;
  if (!looking) showSaved();
  drawPreviewing();
  fetch("preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: PAGE, action: next ? next.action : null, seq }) })
    .then((response) => response.json())
    .then((result) => {
      if (!looking || looking.seq !== seq) return;
      if (result && result.ok) { looking.accepted = true; drawPreviewing(); return; }
      looking = undefined;
      showSaved();
      drawPreviewing();
      toast((result && result.why) || W.notTaken);
    })
    .catch(() => {});
}
/** The look ends here, with nothing sent: Pi is gone, or forgot this page; what comes for the old look is dropped. */
function endLookHere() {
  if (!looking) return;
  lookSeq += 1;
  looking = undefined;
  showSaved();
  drawPreviewing();
}
function showSaved() { if (savedFrame && S) { S.frame = savedFrame; drawFrame(); } }
/** After a list is drawn anew: a look at a choice no longer there ends. */
function checkLook() { if (looking && !lookables.has(looking.key)) setLook(undefined); }
function drawPreviewing() {
  const node = $("previewing");
  const said = Boolean(looking && (looking.accepted || looking.shown));
  node.hidden = !said;
  if (said) node.replaceChildren(el("strong", "", looking.name), el("span", "", W.previewing));
}
/** A choice that is looked at while the pointer is on it (`data-look`, read by one listener below), and saved with a click. */
function lookable(node, action, name, checked, where = "panel") {
  const key = JSON.stringify(action);
  if (!checked) {
    node.dataset.look = key;
    lookables.set(key, { action, name, where });
  }
  node.onclick = async () => {
    const seq = looking && looking.key === key ? looking.seq : undefined;
    if (!checked) await act(action);
    // The look this click was on ends, not a later one.
    if (seq !== undefined && looking && looking.seq === seq) setLook(undefined);
  };
  return node;
}
/** Forget the choices of one place before it is drawn anew. */
function forgetLookables(where) { for (const [key, one] of lookables) if (one.where === where) lookables.delete(key); }
// Where the pointer is decides the look, by the choice's key, not its node: a list drawn anew under a still pointer keeps
// it; leaving the window or the page losing focus ends it.
document.addEventListener("pointerover", (event) => {
  const node = event.target && event.target.closest ? event.target.closest("[data-look]") : null;
  const one = node ? lookables.get(node.dataset.look) : undefined;
  setLook(one ? { action: one.action, name: one.name } : undefined);
});
document.documentElement.addEventListener("pointerleave", () => setLook(undefined));
window.addEventListener("blur", () => setLook(undefined));

let savedTimer;
function flashSaved() { const node = $("saved"); node.textContent = W.saved; node.classList.add("on"); clearTimeout(savedTimer); savedTimer = setTimeout(() => node.classList.remove("on"), 1200); }
let toastTimer;
function hideToast() { $("toast").hidden = true; }
function hideUndoToast() { if (!$("toast-undo").hidden) hideToast(); }
/** A notice at the foot of the page; with `undo`, the number of the change it is about, Undo beside it takes that back. */
function toast(text, undo) {
  $("toast-text").textContent = text;
  const button = $("toast-undo");
  button.hidden = undo === undefined;
  button.textContent = W.undo;
  button.onclick = () => { hideToast(); act({ type: "undo", of: undo }); };
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 6000 : 3800);
}

/* ---------- Drawing runs ---------- */

/** Runs as spans, the runs of one module in one span of its own (`.mod`). */
/**
 * The Nerd Font characters of pill ends and powerline arrows, drawn as shapes one cell wide and one line high: a
 * browser's font may not be the terminal's, and in another font they are wider or sit higher than the pill.
 */
const SHAPES = { "\ue0b6": "round-left", "\ue0b4": "round-right", "\ue0b0": "arrow-right", "\ue0b2": "arrow-left", "\ue0b7": "thin-left", "\ue0b5": "thin-right" };
function runSpan(run) {
  const span = el("span", "run");
  // Exactly its columns wide: two colors meet on a cell's edge, never with a hair of the ground between them.
  if (run.w) span.style.width = `calc(${run.w} * var(--cell))`;
  let text = "";
  const flush = () => { if (text) span.append(document.createTextNode(text)); text = ""; };
  for (const char of run.text) {
    const shape = SHAPES[char];
    if (!shape) { text += char; continue; }
    flush();
    const cell = el("span", `glyph ${shape}`);
    cell.style.setProperty("--shape", run.fg || "currentColor");
    span.append(cell);
  }
  flush();
  return span;
}

function drawRuns(runs, into, marked) {
  let group;
  runs.forEach((run, at) => {
    const span = runSpan(run);
    if (run.fg) span.style.color = run.fg;
    if (run.bg) span.style.backgroundColor = run.bg;
    if (run.bold) span.style.fontWeight = "700";
    // Two filled cells side by side meet at a fraction of a pixel, where the browser smooths each edge and a hair of
    // the ground shows through: each fill reaches one pixel into the next, which is drawn over it.
    if (run.bg && runs[at + 1] && runs[at + 1].bg) span.style.boxShadow = `1px 0 0 0 ${run.bg}`;
    if (marked && run.id) {
      // A module drawn from the sample is outlined in dashes, as a chip placed but not drawn is: not what the terminal shows.
      if (!group || group.dataset.id !== run.id) { group = el("span", S.sampled.includes(run.id) ? "mod sample" : "mod"); group.dataset.id = run.id; into.append(group); }
      group.append(span);
    } else {
      group = undefined;
      into.append(span);
    }
  });
}

/* ---------- The whole page ---------- */

function render() {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(paletteOf(S.surround))) root.style.setProperty(`--${key}`, value);
  root.toggleAttribute("data-light", !S.surround.dark);
  document.title = W.title;
  $("app").hidden = false;
  $("title").textContent = W.title;
  $("problem").hidden = !S.problem;
  $("problem").textContent = S.problem || "";
  // Restore and Undo act at once: a change is undone after, not asked about before.
  const restore = $("restore");
  restore.textContent = W.restore;
  restore.dataset.tip = W.restoreHelp;
  restore.onclick = () => act({ type: "restore" }, W.restored);
  const undo = $("undo");
  undo.textContent = W.undo;
  undo.dataset.tip = W.undoHelp;
  undo.classList.toggle("muted", !S.canUndo);
  undo.setAttribute("aria-disabled", String(!S.canUndo));
  undo.onclick = () => (S.canUndo ? act({ type: "undo" }) : toast(W.refused.nothingToUndo));
  drawPresets();
  $("layout-title").textContent = W.layout;
  $("layout-help").textContent = W.layoutHelp;
  $("width").textContent = S.widthSaid;
  $("input").textContent = W.input;
  drawPreviewing();
  drawGround();
  drawBorder();
  drawRows();
  drawRowTools();
  drawTray();
  drawSide();
  drawPanel();
  drawSettings();
  if (open) { drawInspector(); loadVariants(open.id); }
  fitScreen();
}

/** The screen stands on what the footer is drawn for: with a color set looked at, that set's own background. */
function drawGround() {
  const surround = (S.frame && S.frame.surround) || S.surround;
  $("screen").style.setProperty("--ground", surround.ground);
}

/**
 * The side panel follows what is chosen (not two tabs, of which one would be empty with
 * nothing chosen): Style, or the chosen module's choices, with a way back to Style.
 */
let sideShows;
function drawSide() {
  $("panel").hidden = Boolean(open);
  $("inspector").hidden = !open;
  // Something else shown starts at its top, not where the last one was scrolled to.
  const shows = open ? `module ${open.id}` : "style";
  if (shows !== sideShows) { sideShows = shows; $("side").scrollTop = 0; }
}

/** Drawn again only when what it shows changes: a button rebuilt under a press loses it, as in the inspector. */
const unchanged = (box, parts) => { const key = JSON.stringify(parts); if (box.dataset.key === key) return true; box.dataset.key = key; return false; };

function drawPresets() {
  const box = $("presets");
  if (unchanged(box, [S.use, S.choices.presets, W.custom, W.customHelp, W.presetNames, W.presetHelp])) return;
  box.replaceChildren();
  forgetLookables("presets");
  const names = [...S.choices.presets, "custom"];
  for (const name of names) {
    const label = name === "custom" ? W.custom : W.presetNames[name];
    const button = lookable(segment(label, S.use === name), { type: "use", name }, label, S.use === name, "presets");
    button.dataset.tip = name === "custom" ? W.customHelp : W.presetHelp[name];
    box.append(button);
  }
  checkLook();
}

function segment(label, checked, onPick) {
  const button = el("button", "seg", label);
  button.type = "button";
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(checked));
  if (onPick) button.onclick = () => { if (!checked) onPick(); };
  return button;
}

/** A choice drawn by Pi as the footer would be with it, on `ground`: a look or a color set. */
function tile(label, runs, checked, action, sub, ground) {
  const button = el("button", "tile");
  button.type = "button";
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(checked));
  const drawn = el("span", "drawn");
  if (ground) drawn.style.background = ground;
  if (runs && runs.length) drawRuns(runs, drawn, false);
  button.append(drawn, el("span", "tile-name", label));
  if (sub) button.append(el("span", "tile-sub", sub));
  return lookable(button, action, label, checked);
}

function switchRow(label, on, onToggle, help) {
  const button = el("button", "switch");
  button.type = "button";
  button.setAttribute("role", "switch");
  button.setAttribute("aria-checked", String(on));
  button.append(el("span", "", label), el("span", "track"));
  if (help) button.dataset.tip = help;
  button.onclick = () => onToggle(!on);
  return button;
}

/** The rows as drawn: those above the input box, then those below, each in the order of the settings. */
/**
 * The rows as drawn: those above the input box, then those below, each in the order of the settings. Built anew only
 * when the rows themselves change; with each frame only a line whose drawing changed is drawn again, and what the
 * pointer is on is marked again at once, so nothing under it flickers.
 */
let rowsKey;
function drawRows() {
  const above = $("above");
  const below = $("below");
  // Built again only when the rows themselves change: how many, and which stand above the input box. What they hold is
  // drawn below, row by row, and the gap between them is only a class.
  // The rows as the frame draws them: a change looked at may have other rows. Those of a look are
  // only to see: no row is removed and nothing is dropped on them, as their numbers are not the saved rows'.
  const layout = S.frame.above || S.rows.map((row) => Boolean(row.above));
  const gap = S.frame.rowGap ?? S.rowGap;
  const looked = S.frame.seq !== undefined;
  above.classList.toggle("gap", gap);
  below.classList.toggle("gap", gap);
  const key = JSON.stringify([layout, looked]);
  if (key !== rowsKey) {
    rowsKey = key;
    above.replaceChildren();
    below.replaceChildren();
    layout.forEach((up, index) => {
      const box = el("div", "row");
      box.dataset.row = String(index);
      if (looked) box.dataset.looked = "true";
      box.append(el("span", "line"));
      // Every row can go when there is more than one; its modules go to Not shown.
      if (layout.length > 1 && !looked) {
        const remove = el("button", "row-remove", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", W.removeRow);
        remove.dataset.tip = W.removeRowTip;
        remove.onclick = () => act({ type: "removeRow", row: index }, W.rowRemoved);
        box.append(remove);
      }
      (up ? above : below).append(box);
    });
  }
  for (const box of document.querySelectorAll(".row")) {
    const index = Number(box.dataset.row);
    const runs = S.frame.rows[index] || [];
    const drawn = JSON.stringify(runs);
    if (box.dataset.drawn === drawn) continue;
    box.dataset.drawn = drawn;
    const line = el("span", "line");
    drawRuns(runs, line, true);
    box.replaceChild(line, box.querySelector(".line"));
    box.classList.toggle("empty", !runs.some((run) => run.id));
    if (!looked) for (const node of line.querySelectorAll(".mod")) wireDrag(node, node.dataset.id);
  }
  markPointed();
  drawTray();
  if (open) for (const node of document.querySelectorAll(`.mod[data-id="${CSS.escape(open.id)}"]`)) node.classList.add("open");
}

/** What the pointer is on, marked by the page, not by :hover: a line drawn anew under a still pointer keeps the mark. */
let pointed = { row: undefined, id: undefined };
function markPointed() {
  for (const node of document.querySelectorAll(".pointed")) node.classList.remove("pointed");
  if (pointed.row !== undefined) document.querySelector(`.row[data-row="${pointed.row}"]`)?.classList.add("pointed");
  if (pointed.id !== undefined) for (const node of document.querySelectorAll(`.row .mod[data-id="${CSS.escape(pointed.id)}"]`)) node.classList.add("pointed");
}
document.addEventListener("pointermove", (event) => {
  const target = document.elementFromPoint(event.clientX, event.clientY);
  const row = target && target.closest(".row");
  const mod = target && target.closest(".row .mod");
  const next = { row: row ? row.dataset.row : undefined, id: mod ? mod.dataset.id : undefined };
  if (next.row === pointed.row && next.id === pointed.id) return;
  pointed = next;
  markPointed();
});

function drawRowTools() {
  for (const [id, above, label] of [["add-above", true, W.addAbove], ["add-below", false, W.addBelow]]) {
    const button = $(id);
    button.textContent = `+ ${label}`;
    // At the most rows it stays where it is, dimmed, and says why when pressed.
    button.classList.toggle("muted", !S.roomForRow);
    button.setAttribute("aria-disabled", String(!S.roomForRow));
    button.onclick = () => (S.roomForRow ? act({ type: "addRow", above }) : toast(W.refused.tooMany));
  }
}

/** A module alone, in the look; a ghost is placed but not drawn now. */
function chip(id, ghost) {
  const node = el("span", ghost ? "chip ghost" : "chip");
  node.dataset.id = id;
  const runs = S.chips[id];
  // `*` in the footer's own letters: in the page's, an asterisk stands high above the words after it.
  if (id === S.others) {
    const name = el("span", "name");
    name.append(el("span", "star", S.others), ` ${W.others}`);
    node.append(name);
  } else if (runs && runs.length) { drawRuns(runs, node, false); node.append(el("span", "name", id)); }
  else node.append(el("span", "name", id));
  wireDrag(node, id);
  return node;
}

/** What is typed in Not shown's search: the page's own, not saved. */
let query = "";
let searchWired = false;

/** Every module not drawn now, by its group, as the search finds them. */
function drawTray() {
  $("tray-title").textContent = W.notShown;
  $("tray-help").textContent = W.notShownHelp;
  const search = $("search");
  search.placeholder = W.search;
  search.setAttribute("aria-label", W.search);
  if (!searchWired) { searchWired = true; search.addEventListener("input", () => { query = search.value; drawTray(); }); }
  const box = $("tray-chips");
  // Every module not drawn now: not in a row, hidden, or with no room; and `*` while nothing is at it.
  const all = S.modules.map((one) => ({ ...one, why: notDrawnWhy(one.id) })).filter((one) => one.why);
  $("tray-count").textContent = String(all.length);
  const wanted = query.trim().toLowerCase();
  const said = (one) => [one.id, one.help || "", W.groups[one.group] || ""].join(" ").toLowerCase();
  const found = wanted ? all.filter((one) => said(one).includes(wanted)) : all;
  // Drawn again only when what it holds changes: not with every frame of the footer. Only the chips it holds: another
  // module's text changing does not build it again.
  const key = JSON.stringify([found.map((one) => [one.id, one.why, one.group]), found.map((one) => S.chips[one.id] ?? null), S.skin, all.length]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren();
  for (const group of S.choices.groups) {
    const members = found.filter((one) => one.group === group);
    if (!members.length) continue;
    const section = el("div", "group");
    section.dataset.group = group;
    const chips = el("div", "chips");
    for (const one of members) chips.append(chip(one.id, one.why !== "notPlaced"));
    section.append(el("div", "group-name", W.groups[group]), chips);
    box.append(section);
  }
  if (!all.length) box.append(el("span", "help", W.allShown));
  else if (!found.length) box.append(el("span", "help", W.noMatch));
}

const placedIds = () => new Set(S.rows.flatMap((row) => [...row.left, ...row.right]));
/** The footer as saved: Not shown is about the saved settings, a look changes only the footer. */
const savedRows = () => (savedFrame || S.frame).rows;
const drawnIds = () => new Set(savedRows().flat().map((run) => run.id).filter(Boolean));
/** A status text, or another extension's item: what `*` draws while no row names it. */
const gathered = (id) => id !== S.others && !id.startsWith("custom.") && !S.modules.some((one) => one.id === id && one.values);
/**
 * Why a module is not drawn now, or nothing when it is. A status text no row places is drawn at `*` (or at the end of
 * the last row with no `*`), another extension's item at `*`: with no room there, it is in a row with no room.
 */
function notDrawnWhy(id) {
  const drawn = drawnIds();
  if (drawn.has(id)) return undefined;
  if (id === S.others) return savedRows().flat().some((run) => run.id && !placedIds().has(run.id) && (run.id.startsWith("status.") || run.id.includes("."))) ? undefined : "others";
  if (S.hide.includes(id)) return "hidden";
  if (placedIds().has(id)) return "noRoom";
  if (id.startsWith("status.") || (gathered(id) && placedIds().has(S.others))) return "noRoom";
  return "notPlaced";
}

/** The color sets shown: all, or those of one mood. The page's own choice, not saved. */
let mood = "all";

function drawPanel() {
  if (unchanged($("panel"), [S.skin, S.fill, S.palette, S.samples, S.palettes, mood, S.choices, W])) return;
  forgetLookables("panel");
  $("look-label").textContent = W.look;
  $("look-help").textContent = W.lookHelp;
  $("skins").replaceChildren(...S.choices.skins.map((skin) => tile(skin, S.samples.skins[skin], S.skin === skin, { type: "skin", skin })));
  $("fill-label").textContent = W.fill;
  $("fill-help").textContent = W.fillHelp;
  $("fills").replaceChildren(...[null, ...S.choices.fills].map((fill) => {
    const label = fill === null ? W.asFooter : W.fillNames[fill];
    const checked = (S.fill ?? null) === fill;
    return lookable(segment(label, checked), { type: "fill", fill }, label, checked);
  }));
  $("colors-label").textContent = W.colors;
  $("colors-help").textContent = W.colorsHelp;
  $("moods").replaceChildren(...["all", ...S.choices.moods].map((one) => segment(one === "all" ? W.allMoods : W.moods[one], mood === one, () => { mood = one; drawPanel(); })));
  const shown = S.choices.palettes.filter((palette) => mood === "all" || S.palettes[palette].moods.includes(mood));
  $("palettes").replaceChildren(...shown.map((palette) => tile(palette === "pi" ? W.piTheme : palette, S.samples.palettes[palette], S.palette === palette, { type: "palette", palette }, W.sources[S.palettes[palette].source], S.palettes[palette].ground)));
  checkLook();
}

/** Effects, the gap between rows and the space around the text: under Not shown. */
function drawSettings() {
  if (unchanged($("switches"), [S.effects, S.rowGap, S.padding, S.choices, W])) return;
  $("effects-label").textContent = W.effects;
  $("effects-help").textContent = W.effectsHelp;
  $("switches").replaceChildren(...S.choices.switches.map((name) => switchRow(W.switches[name].label, S.effects[name], (on) => act({ type: "switch", name, on }), W.switches[name].help)));
  $("gap").replaceChildren(switchRow(W.rowGap, S.rowGap, (on) => act({ type: "rowGap", on }), W.rowGapHelp));
  $("padding-label").textContent = W.padding;
  $("padding-help").textContent = W.paddingHelp;
  $("paddings").replaceChildren(...S.choices.paddings.map((padding) => segment(String(padding), S.padding === padding, () => act({ type: "padding", padding }))));
}

/** The screen's padding on both sides together: the left one holds each row's remove button. */
const SIDES = 54;

/** The moving line under the input box, column by column in the terminal's colors, while that effect is on. */
function drawBorder() {
  const colors = S.frame && S.frame.border;
  // Both lines of the input box flow, as in the terminal.
  for (const id of ["input-top", "input-line"]) {
    const line = $(id);
    line.replaceChildren();
    line.classList.toggle("plain", !colors);
    if (!colors) continue;
    for (const color of colors) { const cell = el("span", "", "━"); cell.style.color = color; cell.style.width = "var(--cell)"; line.append(cell); }
  }
}

/* ---------- Colors that read ---------- */

// Each color is used only where it reads. Text is 4.5:1 at least on what it stands on, in a dark theme and a light one (a
// highlighted button's text did not read).
const toRgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const toHex = (rgb) => `#${rgb.map((one) => Math.round(Math.max(0, Math.min(255, one))).toString(16).padStart(2, "0")).join("")}`;
const mix = (a, b, amount) => toHex(toRgb(a).map((one, at) => one + (toRgb(b)[at] - one) * amount));
const luminance = (hex) => { const [r, g, b] = toRgb(hex).map((one) => { const c = one / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** `color` moved toward black or white, only as far as it must, until it reads on every one of `grounds`. */
function ink(color, grounds, least = 4.5) {
  const away = luminance(grounds[0]) > 0.4 ? "#000000" : "#ffffff";
  for (let step = 0; step <= 20; step += 1) {
    const tried = mix(color, away, step / 20);
    if (grounds.every((ground) => contrast(tried, ground) >= least)) return tried;
  }
  return away;
}
/** Text on a fill: whichever of the two reads better. */
const onFill = (fill, a, b) => (contrast(a, fill) >= contrast(b, fill) ? a : b);

/** The page around the screen, light or dark as Pi's theme is: the style's own colors, not the theme's. */
const STYLES = {
  light: { chrome: "#eaf4ff", "chrome-top": "#fffdf7", card: "#ffffff", hover: "#ede9fe", line: "#1e2433", shade: "#d8ccfb", text: "#1e2433", muted: "#56607a", accent: "#7c3aed", danger: "#fb7185" },
  dark: { chrome: "#1d2236", "chrome-top": "#262c48", card: "#2f3754", hover: "#3c4668", line: "#0c101c", shade: "#141827", text: "#f4f6fc", muted: "#b9c2dc", accent: "#a78bfa", danger: "#fb7185" },
};

/** `s`: what the screen stands on and Pi's colors there. Chips and samples stand on it too, so text is measured on it. */
function paletteOf(s) {
  const style = STYLES[s.dark ? "dark" : "light"];
  const grounds = [s.ground, style.chrome, style["chrome-top"], style.card, style.hover];
  const accent = ink(style.accent, grounds, 3);
  return {
    ...style,
    ground: s.ground,
    "pi-text": ink(s.text, [s.ground], 7),
    "pi-muted": ink(s.muted, [s.ground]),
    border: s.border,
    text: ink(style.text, grounds, 7),
    muted: ink(style.muted, grounds),
    accent,
    "accent-ink": ink(style.accent, grounds),
    "on-accent": ink(onFill(accent, "#1e2433", "#ffffff"), [accent]),
    "danger-ink": ink(style.danger, grounds),
    "on-danger": ink("#1e2433", [style.danger]),
  };
}

/**
 * The screen is the terminal's footer: drawn in the terminal's columns, so every module the terminal shows is
 * shown here too, its letters as large as the window lets them be and never larger than the page's own. Its letters are
 * never smaller than `SMALLEST`: a window too narrow for that scrolls the footer sideways.
 */
const SMALLEST = "10px";
function fitScreen() {
  const screen = $("screen");
  const cellAt = (size) => {
    const probe = el("span", "", "MMMMMMMMMM");
    probe.style.visibility = "hidden";
    probe.style.position = "absolute";
    probe.style.font = `${size}/1.5 var(--mono)`;
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width / 10;
    probe.remove();
    return width;
  };
  const cell = cellAt("var(--font)");
  document.documentElement.style.setProperty("--cell", `${cell.toFixed(3)}px`);
  // One column more than the terminal's: the browser lays out a column a fraction wider than measured, and the last
  // pill end must not be cut.
  const fits = (screen.clientWidth - SIDES) / ((S.width + 1) * cell);
  const scale = Math.min(1, Math.max(fits, cellAt(SMALLEST) / cell));
  screen.style.setProperty("--cell", `${(cell * scale).toFixed(3)}px`);
  screen.style.setProperty("--scale", scale.toFixed(4));
  screen.style.setProperty("--columns", String(S.width + 1));
}
let resizing;
window.addEventListener("resize", () => { clearTimeout(resizing); resizing = setTimeout(() => { if (S) fitScreen(); }, 60); });

/* ---------- Dragging ---------- */

function wireDrag(node, id) {
  // From the keyboard too: Tab to a module, Enter or Space opens its own page.
  node.tabIndex = 0;
  node.setAttribute("role", "button");
  node.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openInspector(id); } });
  node.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    down.preventDefault();
    const start = { x: down.clientX, y: down.clientY };
    let moved = false;
    const move = (event) => {
      if (!moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
      if (!moved) { moved = true; beginDrag(node, id); }
      dragTo(event.clientX, event.clientY);
    };
    const up = (event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (moved) endDrag(event.type === "pointerup"); else openInspector(id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
}

function beginDrag(node, id) {
  closeInspector();
  hideTip();
  const ghost = el("div", "drag");
  if (id === S.others) ghost.append(chip(id, false));
  else drawRuns(S.chips[id] || [], ghost, false);
  if (!ghost.childNodes.length) ghost.textContent = id;
  document.body.append(ghost);
  for (const one of document.querySelectorAll(`.mod[data-id="${CSS.escape(id)}"]`)) one.classList.add("picked");
  node.classList.add("picked");
  dragging = { id, ghost, target: undefined, caret: undefined };
  document.body.style.cursor = "grabbing";
}

/** Which side of a row a module stands on in the settings; a status text at `*` stands where `*` is. */
function sideOf(row, id) {
  if (row.left.includes(id)) return "left";
  if (row.right.includes(id)) return "right";
  if (row.left.includes(S.others)) return "left";
  if (row.right.includes(S.others)) return "right";
  return undefined;
}
const settingsId = (row, id) => (row.left.includes(id) || row.right.includes(id) ? id : S.others);

function dragTo(x, y) {
  const { ghost } = dragging;
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
  clearTarget();
  const under = document.elementFromPoint(x, y);
  // Over the screen, the nearest row takes it: the blank lines between rows and the input box are no gap to miss.
  const rowNode = under && (under.closest(".row") || (under.closest(".screen") && nearestRow(y)));
  if (rowNode) { aimAtRow(rowNode, x); return; }
  if (under && under.closest(".tray")) { $("tray").classList.add("target"); dragging.target = { tray: true }; }
}

function nearestRow(y) {
  let best;
  for (const node of document.querySelectorAll(".row")) {
    const rect = node.getBoundingClientRect();
    const away = Math.abs(rect.top + rect.height / 2 - y);
    if (!best || away < best.away) best = { node, away };
  }
  return best && best.node;
}

function aimAtRow(rowNode, x) {
  const index = Number(rowNode.dataset.row);
  const row = S.rows[index];
  rowNode.classList.add("target");
  const line = rowNode.querySelector(".line");
  const box = line.getBoundingClientRect();
  const mods = [...line.querySelectorAll(".mod")].filter((node) => node.dataset.id !== dragging.id).map((node) => ({ node, id: node.dataset.id, rect: node.getBoundingClientRect(), side: sideOf(row, node.dataset.id) }));
  const lefts = mods.filter((one) => one.side === "left");
  const rights = mods.filter((one) => one.side === "right");
  // Between the two sides, the middle of the space between them.
  const leftEnd = lefts.length ? lefts.at(-1).rect.right : box.left;
  const rightStart = rights.length ? rights[0].rect.left : box.right;
  const side = x < (leftEnd + rightStart) / 2 ? "left" : "right";
  const ofSide = side === "left" ? lefts : rights;
  const list = row[side].filter((id) => id !== dragging.id);
  const before = ofSide.find((one) => one.rect.left + one.rect.width / 2 > x);
  let at;
  let caretX;
  if (before) {
    at = list.indexOf(settingsId(row, before.id));
    caretX = before.rect.left - 2;
  } else {
    at = list.length;
    caretX = ofSide.length ? ofSide.at(-1).rect.right + 1 : side === "left" ? box.left : box.right - 2;
  }
  if (at < 0) at = list.length;
  const caret = el("div", "caret");
  const parent = rowNode.getBoundingClientRect();
  caret.style.left = `${caretX - parent.left}px`;
  caret.style.top = "0";
  rowNode.append(caret);
  dragging.caret = caret;
  dragging.target = { row: index, side, index: at };
}

function clearTarget() {
  for (const node of document.querySelectorAll(".target")) node.classList.remove("target");
  if (dragging.caret) dragging.caret.remove();
  dragging.caret = undefined;
  dragging.target = undefined;
}

function endDrag(dropped) {
  const { id, ghost, target } = dragging;
  clearTarget();
  ghost.remove();
  dragging = undefined;
  document.body.style.cursor = "";
  for (const node of document.querySelectorAll(".picked")) node.classList.remove("picked");
  if (!dropped || !target) return;
  if (!target.tray && S.frame.seq !== undefined) return;
  const placed = S.rows.some((row) => row.left.includes(id) || row.right.includes(id));
  if (target.tray) {
    if (placed) act({ type: "takeOut", id }, W.movedOut);
    // A status text or another extension's item at `*` is in no row: to have it not shown, it is hidden.
    else if (gathered(id) && !S.hide.includes(id)) act({ type: "show", id, shown: false }, W.movedOut);
    return;
  }
  act({ type: "move", id, row: target.row, side: target.side, index: target.index });
}

/* ---------- One module's choices ---------- */

let variants; // The module drawn in each color and effect, for the open module.

/** A module's choices, in the side panel in place of Style: what else is on the page stays in view. Chosen again, Style. */
async function openInspector(id) {
  if (id === S.others) return;
  setLook(undefined);
  if (open && open.id === id) { closeInspector(); return; }
  open = { id, hex: undefined, drafts: {} };
  variants = undefined;
  inspectorKey = undefined;
  drawInspector();
  await loadVariants(id);
}

/** The module in each color and effect, drawn by Pi; again after each change, as the choices change with it. */
async function loadVariants(id) {
  try {
    const response = await fetch(`variants?id=${encodeURIComponent(id)}`);
    const drawn = await response.json();
    if (open && open.id === id) { variants = drawn; drawInspector(); }
  } catch { /* the choices show by name */ }
}

function closeInspector() {
  open = undefined;
  inspectorKey = undefined;
  contrastNode = undefined;
  drawSide();
  for (const node of document.querySelectorAll(".mod.open")) node.classList.remove("open");
}
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { if (open) closeInspector(); setLook(undefined); } });

/**
 * Drawn again only when what it shows changes: rebuilt with every state Pi sends, a button under a
 * press was replaced before it was let go, and the press was lost.
 */
let inspectorKey;
function drawInspector() {
  const { id } = open;
  const box = $("inspector");
  const key = JSON.stringify([id, S.styles[id], S.modules.find((one) => one.id === id), S.skin, S.fill, S.hide.includes(id), notDrawnWhy(id) === "notPlaced", S.choices, W, variants]);
  drawSide();
  if (key === inspectorKey) return;
  inspectorKey = key;
  // The panel is drawn again with each change; what is being typed and where stay as they were.
  const typing = document.activeElement && box.contains(document.activeElement) && document.activeElement.dataset.draft
    ? { key: document.activeElement.dataset.draft, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }
    : undefined;
  box.replaceChildren();
  const style = S.styles[id] || {};
  const module = S.modules.find((one) => one.id === id);
  const back = el("button", "button ghost back", W.backToStyle);
  back.type = "button";
  back.onclick = closeInspector;
  const head = el("div", "inspector-head");
  head.append(el("h3", "", id));
  box.append(back, head);
  if (module && module.help) box.append(el("p", "help", module.help));

  const shown = !S.hide.includes(id);
  // A module in no row has nothing to switch on: it shows once it is in a row.
  if (notDrawnWhy(id) === "notPlaced") box.append(el("p", "note", W.notPlacedNote));
  else box.append(switchRow(W.show, shown, (on) => act({ type: "show", id, shown: on })));

  box.append(field(W.block, W.blockHelp, blockCells(id, style)));
  // The color is the block's: with no block there is nothing to color.
  if (hasBlock(style)) box.append(field(W.color, W.colorHelp, colorCells(id, style.color, "color", variants && variants.colors)));
  box.append(field(W.textColor, W.textColorHelp, colorCells(id, style.text, "text", variants && variants.texts)));
  // How well its letters read, as drawn now: updated with each frame, never by building the panel again.
  contrastNode = el("div", "contrast");
  box.append(field(W.contrast, W.contrastHelp, contrastNode));
  drawContrast();
  box.append(switchRow(W.bold, Boolean(style.bold), (on) => act({ type: "bold", id, on }), W.boldHelp));
  box.append(field(W.effect, W.effectHelp, effectCells(id, style)));
  // What only a built-in module has: its values for a format, and the settings of one module.
  if (module && module.values) box.append(field(W.format, W.formatHelp, formatField(id, style, module.values)));
  if (module && module.options && module.options.includes("warn")) box.append(field(W.lines, W.linesHelp, linesField(id, style)));
  if (module && module.options && module.options.includes("levels")) box.append(field(W.levels, W.levelsHelp, levelsField(id, style)));
  // The footer's effects for this module alone: only those its states show.
  if (module && module.stateEffects && module.stateEffects.length) box.append(field(W.stateEffects, W.stateEffectsHelp, stateEffectsField(id, style, module.stateEffects)));

  const restore = el("button", "button", W.restoreModule);
  restore.type = "button";
  restore.onclick = () => { open.drafts = {}; open.hex = undefined; inspectorKey = undefined; drawInspector(); act({ type: "restoreModule", id }, W.moduleRestored); };
  box.append(restore);
  if (typing) {
    const again = box.querySelector(`[data-draft="${CSS.escape(typing.key)}"]`);
    if (again) { again.focus(); try { again.setSelectionRange(typing.start, typing.end); } catch { /* a number field has no selection */ } }
  }
  for (const node of document.querySelectorAll(".mod.open")) node.classList.remove("open");
  for (const node of document.querySelectorAll(`.mod[data-id="${CSS.escape(id)}"]`)) node.classList.add("open");
}

function field(label, help, body) {
  const box = el("div", "field");
  box.append(el("div", "label", label), body);
  if (help) box.append(el("p", "help", help));
  return box;
}

/**
 * Whether the module has a block now, as the footer decides it (`blockOf`): its own, else the footer's fill, else
 * the look's; powerline draws one whatever they say.
 */
const hasBlock = (style) => {
  const chosen = style.block ?? S.fill;
  return S.skin === "powerline" || (chosen ? chosen !== "text" : S.skin === "capsule");
};

/** The module's block: the footer's, text only, a soft one or a solid one, each drawn by Pi. */
function blockCells(id, style) {
  const cells = el("div", "cells four");
  cells.append(cell(W.asFooter, variants && variants.blocks.default, !style.block, () => act({ type: "block", id, block: null })));
  for (const fill of S.choices.fills) cells.append(cell(W.fillNames[fill], variants && variants.blocks[fill], style.block === fill, () => act({ type: "block", id, block: fill })));
  return cells;
}

/** The lowest contrast of the open module's letters on what they stand on, in the footer as drawn now; its ends, arrows and brackets are not letters (`edge`). */
let contrastNode;
function drawContrast() {
  if (!contrastNode || !open) return;
  const ground = ((S.frame && S.frame.surround) || S.surround).ground;
  const runs = S.frame.rows.flat().filter((run) => run.id === open.id && !run.edge && run.fg && run.text.trim());
  const lowest = runs.length ? Math.min(...runs.map((run) => contrast(run.fg, run.bg || ground))) : undefined;
  contrastNode.textContent = lowest === undefined ? "–" : `${lowest.toFixed(1)}:1`;
}

function cell(name, runs, checked, onPick, className = "cell") {
  const button = el("button", className);
  button.type = "button";
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(checked));
  const drawn = el("span", "drawn");
  if (runs && runs.length) drawRuns(runs, drawn, false); else drawn.textContent = "·";
  button.append(drawn, el("span", "", name));
  // The chosen one again changes nothing: nothing is sent, as with the other choices.
  button.onclick = () => { if (!checked) onPick(); };
  return button;
}

/** The module's color or its letters': default, the nine, Pi's theme's by name, or any color. */
function colorCells(id, own, type, drawn) {
  const box = el("div");
  const cells = el("div", "cells");
  const isHex = typeof own === "string" && own.startsWith("#");
  const pick = (color) => act({ type, id, color });
  cells.append(cell(W.asFooter, drawn && drawn.default, !own, () => pick(null), "cell wide"));
  // Each color with its tones: light, the color, deep.
  for (const color of S.choices.colors) {
    for (const name of [`${color}-light`, color, `${color}-deep`]) {
      const tone = name === color ? undefined : name.slice(color.length + 1);
      cells.append(cell(tone ? `${W.toneNames[tone]} ${W.colorNames[color]}` : W.colorNames[color], drawn && drawn[name], own === name, () => pick(name)));
    }
  }
  const theme = el("div", "cells");
  for (const color of S.choices.piColors) theme.append(cell(color, drawn && drawn[color], own === color, () => pick(color)));
  box.append(cells, el("div", "sublabel", W.piColors), theme);
  box.append(picker(isHex ? own : open.hex || "#7aa2f7", isHex, pick));
  return box;
}

/** A text field of the browser's own, in the page's look (the one control the page does not draw itself); its draft kept by key. */
function draftInput(key, saved, attributes) {
  const input = el("input", "text-input");
  Object.assign(input, attributes);
  input.dataset.draft = key;
  input.value = key in open.drafts ? open.drafts[key] : saved;
  input.addEventListener("input", () => { open.drafts[key] = input.value; });
  return input;
}

function formatField(id, style, values) {
  const box = el("div", "format");
  const input = draftInput("format", style.format || "", { placeholder: W.formatEmpty, spellcheck: false, maxLength: S.choices.formatMost });
  input.setAttribute("aria-label", W.format);
  const save = () => { delete open.drafts.format; act({ type: "format", id, format: input.value.trim() ? input.value : null }); };
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") save(); });
  const chips = el("div", "value-chips");
  for (const { name, label, now } of values) {
    // What it is in words first; what goes into the field; what it shows now.
    const chip = el("button", "value-chip", label);
    chip.type = "button";
    chip.append(el("span", "value-name", `{${name}}`));
    if (now) chip.append(el("span", "value-now", now));
    // Put in where the cursor is, the field still being typed in.
    chip.onmousedown = (event) => event.preventDefault();
    chip.onclick = () => {
      const at = input.selectionStart ?? input.value.length;
      const to = input.selectionEnd ?? at;
      input.value = `${input.value.slice(0, at)}{${name}}${input.value.slice(to)}`;
      open.drafts.format = input.value;
      input.focus();
      input.setSelectionRange(at + name.length + 2, at + name.length + 2);
    };
    chips.append(chip);
  }
  box.append(input, chips);
  return box;
}

function linesField(id, style) {
  const box = el("div", "lines");
  const number = (key, label, saved) => {
    const row = el("label", "line-row");
    const input = draftInput(key, saved === undefined ? "" : String(saved), { type: "number", min: 0, max: 100, step: 1, placeholder: key === "warn" ? "70" : "90" });
    input.addEventListener("keydown", (event) => { if (event.key === "Enter") save(); });
    row.append(el("span", "", label), input, el("span", "unit", "%"));
    return { row, input };
  };
  const warn = number("warn", W.warn, style.warn);
  const error = number("error", W.error, style.error);
  const valueOf = (input) => (input.value.trim() === "" ? null : Number(input.value));
  function save() { delete open.drafts.warn; delete open.drafts.error; act({ type: "lines", id, warn: valueOf(warn.input), error: valueOf(error.input) }); }
  box.append(warn.row, error.row);
  return box;
}

function levelsField(id, style) {
  const box = el("div", "levels");
  const levels = style.levels || {};
  for (const level of S.choices.levels) {
    const row = el("div", "level-row");
    row.append(el("span", "level-name", level));
    const choices = el("div", "segmented level-choices");
    choices.setAttribute("role", "radiogroup");
    choices.setAttribute("aria-label", level);
    for (const effect of [null, ...S.choices.effects]) {
      const button = el("button", "seg", effect === null ? W.asFooter : W.effectNames[effect]);
      button.type = "button";
      button.setAttribute("role", "radio");
      const chosen = (levels[level] || null) === effect;
      button.setAttribute("aria-checked", String(chosen));
      button.onclick = () => { if (!chosen) act({ type: "level", id, level, effect }); };
      choices.append(button);
    }
    row.append(choices);
    box.append(row);
  }
  return box;
}

function stateEffectsField(id, style, names) {
  const box = el("div", "levels");
  const own = style.effects || {};
  for (const name of names) {
    const row = el("div", "level-row");
    row.append(el("span", "level-name", W.switches[name].label));
    const choices = el("div", "segmented level-choices");
    choices.setAttribute("role", "radiogroup");
    choices.setAttribute("aria-label", W.switches[name].label);
    for (const [label, on] of [[W.asFooter, null], [W.on, true], [W.off, false]]) {
      const button = el("button", "seg", label);
      button.type = "button";
      button.setAttribute("role", "radio");
      const chosen = (own[name] ?? null) === on;
      button.setAttribute("aria-checked", String(chosen));
      button.onclick = () => { if (!chosen) act({ type: "stateEffect", id, name, on }); };
      choices.append(button);
    }
    row.append(choices);
    box.append(row);
  }
  return box;
}

function effectCells(id, style) {
  const cells = el("div", "cells");
  const own = style.effect;
  cells.append(cell(W.asFooter, variants && variants.effects.default, !own, () => act({ type: "effect", id, effect: null })));
  for (const effect of S.choices.effects) cells.append(cell(W.effectNames[effect], variants && variants.effects[effect], own === effect, () => act({ type: "effect", id, effect })));
  return cells;
}

/** Any color: saturation and brightness on a square, the hue on a bar, or typed as #rrggbb. Saved when let go. */
function picker(start, chosen, onPick) {
  const box = el("div", "picker");
  const title = el("div", "label", W.any);
  let [h, s, v] = hsvOf(start);
  const sv = el("div", "sv");
  const svKnob = el("span", "knob");
  sv.append(svKnob);
  const hue = el("div", "hue");
  const hueKnob = el("span", "knob");
  hue.append(hueKnob);
  const row = el("div", "hex-row");
  const swatch = el("span", "swatch");
  const input = el("input", "hex");
  input.spellcheck = false;
  input.maxLength = 7;
  input.setAttribute("aria-label", W.any);
  row.append(swatch, input);
  const paint = () => {
    const hex = hexOf(h, s, v);
    sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h}, 100%, 50%))`;
    svKnob.style.left = `${s * 100}%`;
    svKnob.style.top = `${(1 - v) * 100}%`;
    hueKnob.style.left = `${(h / 360) * 100}%`;
    hueKnob.style.background = `hsl(${h}, 100%, 50%)`;
    svKnob.style.background = hex;
    swatch.style.background = hex;
    if (document.activeElement !== input) input.value = hex;
  };
  // Kept for the next drawing only when the user moved it: drawn from a saved color, it is not, so after Restore
  // this module the picker does not come back at the color taken away.
  const moved = () => { if (open) open.hex = hexOf(h, s, v); };
  const drag = (area, onMove) => {
    area.addEventListener("pointerdown", (down) => {
      area.setPointerCapture(down.pointerId);
      const at = (event) => { const rect = area.getBoundingClientRect(); onMove(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))); paint(); moved(); };
      at(down);
      const move = (event) => at(event);
      const up = () => { area.removeEventListener("pointermove", move); area.removeEventListener("pointerup", up); onPick(hexOf(h, s, v)); };
      area.addEventListener("pointermove", move);
      area.addEventListener("pointerup", up);
    });
  };
  drag(sv, (x, y) => { s = x; v = 1 - y; });
  drag(hue, (x) => { h = Math.round(x * 360) % 360; });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const value = input.value.trim().toLowerCase();
    const hex = /^#?[0-9a-f]{6}$/.test(value) ? (value.startsWith("#") ? value : `#${value}`) : undefined;
    if (!hex) { input.value = hexOf(h, s, v); return; }
    [h, s, v] = hsvOf(hex);
    paint();
    moved();
    onPick(hex);
  });
  box.append(title, sv, hue, row);
  if (chosen) box.style.borderColor = "var(--accent)";
  paint();
  return box;
}

function hsvOf(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((h * 60 + 360) % 360), max ? d / max : 0, max];
}
function hexOf(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `#${[f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;
}

/* ---------- Tips ---------- */

// One tip for the whole page, followed by where the pointer is: the footer is drawn anew with every frame, so a tip
// cannot hang on one element.
let tipTimer;
let tipKey;
let pointer = { x: 0, y: 0 };
const tipTarget = (node) => node && node.closest && node.closest(".mod, .chip, [data-tip]");
const keyOf = (node) => (node.dataset.id !== undefined ? `id:${node.dataset.id}` : `tip:${node.dataset.tip}`);
document.addEventListener("pointermove", (event) => {
  pointer = { x: event.clientX, y: event.clientY };
  const node = dragging ? undefined : tipTarget(event.target);
  const key = node ? keyOf(node) : undefined;
  if (key === tipKey) return;
  hideTip();
  tipKey = key;
  if (key) tipTimer = setTimeout(showTip, 350);
});
document.addEventListener("pointerdown", () => { hideTip(); tipKey = undefined; });

function showTip() {
  const node = tipTarget(document.elementFromPoint(pointer.x, pointer.y));
  if (!node || keyOf(node) !== tipKey) return;
  const tip = $("tip");
  tip.replaceChildren();
  const id = node.dataset.id;
  if (id !== undefined) {
    const module = S.modules.find((one) => one.id === id);
    tip.append(el("div", "tip-name", id === S.others ? `${S.others} ${W.others}` : id));
    if (module && module.help) tip.append(el("div", "tip-help", module.help));
    const why = notDrawnWhy(id);
    const note = why === "hidden" ? W.hiddenNote : why === "noRoom" ? W.noRoomNote : why === "others" ? W.othersNote : S.untrusted.includes(id) ? W.untrustedNote : S.sampled.includes(id) ? W.sampleNote : undefined;
    if (note) tip.append(el("div", "tip-note", note));
  } else tip.append(el("div", "tip-help", node.dataset.tip));
  tip.hidden = false;
  const rect = node.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.left + rect.width / 2 - width / 2));
  const top = rect.top - height - 8 >= 8 ? rect.top - height - 8 : rect.bottom + 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
function hideTip() { clearTimeout(tipTimer); $("tip").hidden = true; }
