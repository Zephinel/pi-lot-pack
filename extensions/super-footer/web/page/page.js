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
let pressing; // The press on a module that owns the pointer until it ends: { pointerId, stop }.

/* ---------- Talking to Pi ---------- */

/** This page's name for itself: the server keeps each page's change to take back and look apart. */
const PAGE = [...crypto.getRandomValues(new Uint8Array(18))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const events = new EventSource(`events?page=${PAGE}`);
// The server forgets a page whose connection ended: after it comes back, what the page looked at is gone with it.
events.addEventListener("open", () => { endLookHere(); });
let lostTimer;
events.addEventListener("state", (event) => {
  clearTimeout(lostTimer);
  $("lost").hidden = true;
  const frame = S && S.frame;
  const rows = S && JSON.stringify(S.rows);
  S = JSON.parse(event.data);
  S.frame = frame || { rows: [], hidden: [] };
  W = S.words;
  // A drag is aimed at the rows it started on: when they change (in the terminal, in another window), it ends, and
  // drops nothing.
  if (dragging && JSON.stringify(S.rows) !== rows) endDrag(false);
  render();
  questionFollows();
});
/**
 * A frame of the footer as saved comes without `seq`, one of a change looked at with the `seq` of that look: the
 * saved one is kept, for the library and for when the look ends; one of another look is old, and dropped.
 */
events.addEventListener("frame", (event) => {
  if (!S) return;
  const frame = JSON.parse(event.data);
  if (frame.seq === undefined) {
    savedFrame = frame;
    // Pi sends a state, then the footer drawn from it: from here the rows on the page are these.
    drawnRows = { rows: S.rows, keys: S.rowKeys };
    trayFollows();
    if (looking && looking.shown) return;
  } else {
    if (!looking || frame.seq < looking.since || frame.seq > looking.seq) return;
    looking.shown = true;
  }
  S.frame = frame;
  drawFrame();
});
events.addEventListener("closed", () => { events.close(); showLost(W ? W.closed : ""); });
events.addEventListener("error", () => { clearTimeout(lostTimer); lostTimer = setTimeout(() => { if (events.readyState !== EventSource.OPEN && W) showLost(events.readyState === EventSource.CLOSED ? W.closed : W.lost); }, 4000); });

/**
 * A text as it should read, written only when it reads otherwise: each state Pi sends draws the page again, and a text
 * written anew, even the same one, is laid out and drawn again.
 */
const say = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/** Pi gone or the page closed: a line at the top, the page still there to read. */
function showLost(text) { $("lost").textContent = text; $("lost").hidden = false; endLookHere(); }
/** The footer as last sent, drawn again. */
function drawFrame() { drawGround(); drawBorder(); drawContrast(); drawRows(); }

/**
 * A change sent to Pi, after the ones sent before it have been answered: two sent at once could be saved in another order
 * than they were made, and the earlier one be the one kept. Each caller gets its own answer; one that failed does not
 * hold up the next. A look (`preview`) is not a change and does not wait.
 */
let acting = Promise.resolve();
function act(body, said) {
  const mine = acting.then(() => sendChange(body, said));
  acting = mine.then(() => {}, () => {});
  return mine;
}
/**
 * Each failure says only what is known: not reached, not taken, or not read. `said`: what a notice says once it is
 * saved, with Undo beside it.
 */
async function sendChange(body, said) {
  let response;
  try { response = await fetch("act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: PAGE, action: body }) }); } catch { toast(W.lost); return false; }
  if (!response.ok) { toast(W.notTaken); return false; }
  let result;
  try { result = await response.json(); } catch { result = undefined; }
  if (!result || typeof result !== "object" || typeof result.ok !== "boolean") { toast(W.unreadAnswer); return false; }
  // Undo beside a notice only for a change that can be taken back, and naming it (`undo`); a change with no notice of
  // its own takes away the Undo of one before it, which it is no longer about.
  // A choice already in use comes back unchanged: it says nothing, and the notice of the change before it, with its
  // Undo, stays.
  const changed = result.changed === true;
  if (!result.ok) toast(result.why || W.notTaken);
  else if (changed) { flashSaved(); if (said) toast(said, result.undo); else hideUndoToast(); }
  if (result.ok && Array.isArray(result.unreadable)) askUnreadable(result.unreadable);
  return result.ok;
}

/* ---------- A picked text color that is hard to read ---------- */

/** The text colors the user chose to keep on this page, each with its module: not asked about again. */
const keptColors = new Set();
const colorKey = (one) => `${one.id} ${one.color}`;
/** What the open question is about: { id, color, seen }, `seen` once a state from Pi said so too. */
let asked = [];
/** A change, already saved, made text colors the user picked hard to read: adjust them, or keep them. Escape keeps them. */
function askUnreadable(found) {
  const more = found.filter((one) => !keptColors.has(colorKey(one)));
  if (!more.length) return;
  // An answer to a change sent before the question came: asked about together.
  asked = [...asked.filter((one) => !more.some((other) => other.id === one.id)), ...more.map((one) => ({ ...one, seen: stillHard(one) }))];
  drawQuestion();
}
const stillHard = ({ id, color }) => S.unreadable.includes(id) && S.styles[id].text === color;
/**
 * The question follows the settings as saved: a text that reads again, or has another color (a later change, another
 * window), goes from it, and with none left it closes. A module is taken off only after a state had it: the answer to
 * a change can come before the state it made.
 */
function questionFollows() {
  // Just closed with Escape, its event still to come: answered, not to be opened again.
  if (!asked.length || !$("unreadable").open) return;
  for (const one of asked) if (stillHard(one)) one.seen = true;
  const left = asked.filter((one) => !one.seen || stillHard(one));
  if (left.length === asked.length) return;
  asked = left;
  drawQuestion();
}
function drawQuestion() {
  const box = $("unreadable");
  if (!asked.length) { if (box.open) box.close(); return; }
  const words = W.unreadable;
  say($("unreadable-title"), words.title);
  say($("unreadable-text"), asked.length === 1 ? words.one : words.many);
  $("unreadable-modules").replaceChildren(...asked.map((one) => el("li", "", one.id)));
  say($("unreadable-later"), words.later);
  const adjust = $("unreadable-adjust");
  say(adjust, words.adjust);
  adjust.onclick = () => { const modules = asked; asked = []; box.close(); makeReadable(modules); };
  const keep = $("unreadable-keep");
  say(keep, words.keep);
  const kept = () => { for (const one of asked) keptColors.add(colorKey(one)); asked = []; };
  keep.onclick = () => { kept(); box.close(); };
  // Closed by the browser, with Escape: the event comes a little later, when another question may be open already.
  box.onclose = () => { if (!box.open) kept(); };
  if (!box.open) box.showModal();
}
/** The picked text colors taken out, so that the footer picks ones that read. Picked again, they are asked about again. */
function makeReadable(modules) {
  for (const one of modules) keptColors.delete(colorKey(one));
  return act({ type: "readableText", modules: modules.map(({ id, color }) => ({ id, color })) }, W.unreadable.adjusted);
}

/* ---------- Looking before choosing ---------- */

/**
 * The choice the pointer is on: Pi draws this page's footer with it, and saves nothing; with none, the
 * footer is as saved again. A click on it saves it, as any choice.
 */
// One place changes what is looked at: `setLook`. Each look has a number, `seq`, that Pi keeps
// with it and sends back on its frames; a reply or a frame of an earlier look is old, whatever order they come in.
let looking; // { key, seq, since, shown }
// A slider being moved owns the look until its value is saved or taken back: the pointer passes over other choices on the
// way, and leaves the window. Its looks follow each other closely, so a frame of any of them is shown (`since`), not only
// of the last: else none would be while it moves.
let lookHeld; // { next, waits, sent }
let lookSeq = 0;
let savedFrame; // The last frame of the footer as saved.
/** The choices that can be looked at, by their action's key, and where they are: the presets, or the side panel. */
const lookables = new Map();
/**
 * `kept`: with no look next, the footer stays as it is drawn until Pi's next frame of the saved settings, which Pi sends
 * once the look ends.
 */
function setLook(next, kept = false) {
  const key = next ? JSON.stringify(next.action) : undefined;
  if ((looking && looking.key) === key) return;
  lookSeq += 1;
  const seq = lookSeq;
  const on = lookHeld && looking;
  looking = next ? { key, seq, since: on ? looking.since : seq, shown: Boolean(on && looking.shown) } : undefined;
  if (!looking && !kept) showSaved();
  fetch("preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: PAGE, action: next ? next.action : null, seq }) })
    .then((response) => response.json())
    .then((result) => {
      if (!looking || looking.seq !== seq) return;
      if (result && result.ok) return;
      looking = undefined;
      showSaved();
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
}
/** The look of a slider at `action`: the newest one, once each time the browser draws. */
function holdLook(action) {
  // Moved again while the value before waits for its answer: a look of its own, which that answer does not end.
  if (!lookHeld) { lookHeld = {}; setLook(undefined, true); } else if (lookHeld.sent) lookHeld = {};
  const held = lookHeld;
  held.next = action;
  if (held.waits) return;
  held.waits = true;
  requestAnimationFrame(() => { held.waits = false; if (lookHeld === held && held.next) setLook({ action: held.next }); });
}
/** The slider's look ends: `saved`, it stays drawn until Pi's frame of the new settings, as after a click. */
function releaseLook(held, saved) {
  if (!held || lookHeld !== held) return;
  lookHeld = undefined;
  setLook(undefined, saved);
}
function showSaved() { if (savedFrame && S) { S.frame = savedFrame; drawFrame(); } }
/**
 * After a list is drawn anew: a look at a choice no longer there ends. The footer stays as drawn until Pi's next frame
 * of the saved settings: drawn anew for a new state, the frame of that state comes just after it, and the one the page
 * has is from before it.
 */
function checkLook() { if (!lookHeld && looking && !lookables.has(looking.key)) setLook(undefined, true); }
/** A choice that is looked at while the pointer is on it (`data-look`, read by one listener below), and saved with a click. */
function lookable(node, action, checked, where = "panel") {
  const key = JSON.stringify(action);
  if (!checked) {
    node.dataset.look = key;
    lookables.set(key, { action, where });
  }
  // The choice in use is not looked at, but a click on it is sent as any other: what the page shows as in use may
  // already be on its way out, behind a change not answered yet. Pi answers that nothing changed when it is in use.
  node.onclick = async () => {
    const seq = looking && looking.key === key ? looking.seq : undefined;
    const saved = await act(action);
    // The look this click was on ends, not a later one. Saved, it stays drawn until Pi's frame of the new settings
    // comes: that frame comes on its own way, after the answer or before it, and the saved frame the page has until then
    // is of the settings before the click, which would flash between the look and the same choice saved.
    if (seq !== undefined && looking && looking.seq === seq) setLook(undefined, saved);
  };
  return node;
}
/** Forget the choices of one place before it is drawn anew. */
function forgetLookables(where) { for (const [key, one] of lookables) if (one.where === where) lookables.delete(key); }
// Where the pointer is decides the look, by the choice's key, not its node: a list drawn anew under a still pointer keeps
// it; leaving the window or the page losing focus ends it. Only a pointer that moves changes it: the page scrolled under a
// still pointer brings other choices under it, which the person did not point at.
let pointedFrom;
function pointerMoved(event) {
  const at = `${event.screenX},${event.screenY}`;
  if (at === pointedFrom) return false;
  pointedFrom = at;
  return true;
}
function lookAtPointer(event) {
  if (!pointerMoved(event) || lookHeld) return;
  const node = event.target && event.target.closest ? event.target.closest("[data-look]") : null;
  const one = node ? lookables.get(node.dataset.look) : undefined;
  // In the gap between two choices of the list the look is in (the list itself) it stays, so that the footer does not
  // flash back to the saved one on the way from one choice to the next. The choice in use, which has no look, another
  // list and anywhere else end it.
  const list = !node && looking && event.target && event.target.matches && event.target.matches(".tiles, .segmented, .palettes, .swatch-picks") ? event.target : undefined;
  const between = Boolean(list && [...list.querySelectorAll("[data-look]")].some((one) => one.dataset.look === looking.key));
  if (!between) setLook(one ? { action: one.action } : undefined);
  // Between the tiles the card keeps the theme looked at: the page does not flash back to the saved one on the way
  // from one theme to the next.
  if (themesOpen()) {
    const name = themeAt(event.target);
    if (name || !(event.target.closest && event.target.closest("#themes"))) lookAtTheme(name);
  }
}
// Over: a choice reached by a touch, which comes with no move. Move: the pointer moved on after a scroll, over the choice
// the scroll brought under it, where no over comes again.
document.addEventListener("pointerover", lookAtPointer);
document.addEventListener("pointermove", lookAtPointer);
document.documentElement.addEventListener("pointerleave", () => { if (!lookHeld) setLook(undefined); if (S) lookAtTheme(undefined); });
window.addEventListener("blur", () => { if (!lookHeld) setLook(undefined); if (S) lookAtTheme(undefined); });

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

const { paint, repaintAll, canvasOf } = FooterCells;

/**
 * Runs drawn on a canvas, as a terminal draws its cells (`cells.js`). Over it, a box for each run, exactly its columns
 * wide and its text unseen: what the pointer is on, a drag, the focus and a screen reader go by these. The runs of one
 * module are in a box of their own (`.mod`). `fade`: how opaque each run is drawn, and on what (`fadeOf`).
 */
function drawRuns(runs, into, marked, fade) {
  const nodes = [];
  let group;
  for (const run of runs) {
    const span = el("span", "run", run.text);
    if (run.w) span.style.width = `calc(${run.w} * var(--cell))`;
    if (marked && run.id) {
      if (!group || group.dataset.id !== run.id) { group = el("span", S.sampled.includes(run.id) ? "mod sample" : "mod"); group.dataset.id = run.id; nodes.push(group); }
      group.append(span);
    } else {
      group = undefined;
      nodes.push(span);
    }
  }
  into.replaceChildren(canvasOf(into), ...nodes);
  paint(into, runs, fade || {});
}

/**
 * How opaque each run of a row is drawn: a module drawn from the sample at half, as it is not what the terminal shows;
 * the one being dragged at a quarter; one that is both at both. Where two modules meet, each color as its module. On the
 * screen's ground, its colors mixed with it.
 */
function fadeOf(runs) {
  const strength = (id) => (id && S.sampled.includes(id) ? 0.5 : 1) * (dragging && id === dragging.id ? 0.25 : 1);
  return { alpha: runs.map((run) => (run.joint ? { fg: strength(run.joint.ink), bg: strength(run.joint.ground) } : strength(run.id))), ground: groundNow() };
}

/* ---------- The whole page ---------- */

function render() {
  const root = document.documentElement;
  paintPage();
  if (document.title !== W.title) document.title = W.title;
  $("app").hidden = false;
  say($("title"), W.title);
  $("problem").hidden = !S.problem;
  say($("problem"), S.problem || "");
  // Restore and Undo act at once: a change is undone after, not asked about before.
  const restore = $("restore");
  say(restore, W.restore);
  restore.dataset.tip = W.restoreHelp;
  restore.onclick = () => act({ type: "restore" }, W.restored);
  const undo = $("undo");
  say(undo, W.undo);
  undo.dataset.tip = W.undoHelp;
  undo.classList.toggle("muted", !S.canUndo);
  undo.setAttribute("aria-disabled", String(!S.canUndo));
  undo.onclick = () => (S.canUndo ? act({ type: "undo" }) : toast(W.refused.nothingToUndo));
  drawPresets();
  drawThemes();
  say($("layout-title"), W.layout);
  say($("layout-help"), W.layoutHelp);
  say($("width"), S.widthSaid);
  if (!unchanged($("sample-data"), [S.sampleData, W.sampleData, W.sampleDataHelp])) $("sample-data").replaceChildren(switchRow(W.sampleData, S.sampleData, (on) => act({ type: "sampleData", on }), W.sampleDataHelp));
  say($("input"), W.input);
  // The screen's cells measured before its rows are drawn in them.
  fitScreen();
  drawGround();
  drawBorder();
  drawRows();
  drawRowTools();
  drawTray();
  drawSide();
  drawPanel();
  drawSettings();
  if (open) { drawInspector(); loadVariants(open.id); }
  // Measured again with the whole page drawn: what it holds now may have brought a scroll bar, the screen narrower. Its
  // drawings are drawn again only if their cells changed.
  fitScreen();
  holdScreen();
}

/*
 * The footer, with its title and its buttons, stays in view under the bar while the page scrolls, so that a module
 * dragged up from the library reaches it: scrolled away, it went under the bar, and the drop fell on the bar. Placed by
 * what is measured, as the bar wraps on a narrow window and the footer grows with each row. Only while it takes no more than 3/5 of the window's height: in a shorter window the
 * footer scrolls away as before.
 */
const HELD_AT_MOST = 3 / 5;
let holding;
function holdScreen() {
  if (holding) return;
  holding = new ResizeObserver(placeHeld);
  holding.observe($("bar"));
  holding.observe($("stage"));
}
function placeHeld() {
  const root = document.documentElement;
  const bar = $("bar").getBoundingClientRect().height;
  // From the bar to the foot of the buttons: the room under them is the stage's own.
  const held = bar + $("stage").getBoundingClientRect().height - parseFloat(getComputedStyle($("stage")).paddingBottom);
  root.style.setProperty("--bar", `${bar}px`);
  root.style.setProperty("--held", `${held}px`);
  root.classList.toggle("held", held <= window.innerHeight * HELD_AT_MOST);
}

/** The screen stands on what the footer is drawn for: with a color set looked at, that set's own background. */
const groundNow = () => ((S.frame && S.frame.surround) || S.surround).ground;
function drawGround() {
  $("screen").style.setProperty("--ground", groundNow());
}

/**
 * The side panel follows what is chosen: Style or Effects, chosen at its top, or the chosen module's choices in their
 * place, with a way back to Style. Which of the two is the page's own, not saved.
 */
let sideTab = "style";
let sideShows;
function drawSide() {
  $("side-tabs").hidden = Boolean(open);
  if (!unchanged($("side-tabs"), [sideTab, W.style, W.effects])) {
    $("side-tabs").replaceChildren(...[["style", W.style], ["effects", W.effects]].map(([tab, label]) => segment(label, sideTab === tab, () => { sideTab = tab; drawSide(); })));
  }
  $("panel").hidden = Boolean(open) || sideTab !== "style";
  $("settings").hidden = Boolean(open) || sideTab !== "effects";
  $("inspector").hidden = !open;
  // Something else shown starts at its top, not where the last one was scrolled to.
  const shows = open ? `module ${open.id}` : sideTab;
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
    const button = lookable(segment(label, S.use === name), { type: "use", name }, S.use === name, "presets");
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
  if (onPick) button.onclick = () => onPick();
  return button;
}

/** A choice drawn by Pi as the footer would be with it, on `ground`: a join, an end or a color set. */
function tile(label, runs, checked, action, sub, ground, where) {
  const button = el("button", "tile");
  button.type = "button";
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(checked));
  const drawn = el("span", "drawn");
  if (ground) drawn.style.background = ground;
  if (runs && runs.length) drawRuns(runs, drawn, false);
  button.append(drawn, el("span", "tile-name", label));
  if (sub) button.append(el("span", "tile-sub", sub));
  return lookable(button, action, checked, where);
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
// The saved rows the rows on the page stand for, with Pi's key for each: those of the state the last footer as saved
// was drawn from. A state comes before its footer, and until that comes the rows drawn are the ones before it. What a
// pointer is over and what is sent both come from here, and a drag keeps the one it started with.
let drawnRows; // { rows, keys }
/** The runs each row is drawn with now: a drag draws them again with the module it takes fainter. */
const rowRuns = new WeakMap();
/** The rows that hold the module `id`, drawn again as they are, each module as opaque as it is now. */
function repaintRows(id) {
  for (const box of document.querySelectorAll(".row")) {
    const runs = rowRuns.get(box);
    if (runs && runs.some((run) => run.id === id)) paint(box.querySelector(".line"), runs, fadeOf(runs));
  }
}
const drawnNow = () => drawnRows || { rows: S.rows, keys: S.rowKeys };
function drawRows() {
  // A drag holds the rows and the library as they were, whatever a frame or a state brings: both follow when it ends.
  if (dragging) return;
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
  // Marks go on the nodes made here: those drawn before keep theirs.
  let made = key !== rowsKey;
  if (key !== rowsKey) {
    rowsKey = key;
    above.replaceChildren();
    below.replaceChildren();
    layout.forEach((up, index) => {
      const box = el("div", "row");
      box.dataset.row = String(index);
      if (looked) box.dataset.looked = "true";
      box.append(el("span", "line"));
      // Every row can go when there is more than one; its modules go out of the footer.
      if (layout.length > 1 && !looked) {
        const remove = el("button", "row-remove", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", W.removeRow);
        remove.dataset.tip = W.removeRowTip;
        // With the rows it was aimed at: Pi takes it only while that row is still the one drawn here.
        remove.onclick = () => act({ type: "removeRow", row: index, aimed: drawnNow().keys[index] }, W.rowRemoved);
        box.append(remove);
      }
      (up ? above : below).append(box);
    });
  }
  for (const box of document.querySelectorAll(".row")) {
    const index = Number(box.dataset.row);
    const runs = S.frame.rows[index] || [];
    // Which of them are drawn from the sample is part of it: they are faded, mixed with the ground they stand on.
    const drawn = JSON.stringify([runs, runs.filter((run) => S.sampled.includes(run.id)).map((run) => run.id), groundNow()]);
    if (box.dataset.drawn === drawn) continue;
    box.dataset.drawn = drawn;
    // The line and its canvas stay: only the runs in it are made again.
    const line = box.querySelector(".line");
    rowRuns.set(box, runs);
    drawRuns(runs, line, true, fadeOf(runs));
    box.classList.toggle("empty", !runs.some((run) => run.id));
    if (!looked) for (const node of line.querySelectorAll(".mod")) wireDrag(node, node.dataset.id);
    made = true;
  }
  if (!made) return;
  markPointed();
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
    say(button, `+ ${label}`);
    // At the most rows it stays where it is, dimmed, and says why when pressed.
    button.classList.toggle("muted", !S.roomForRow);
    button.setAttribute("aria-disabled", String(!S.roomForRow));
    button.onclick = () => (S.roomForRow ? act({ type: "addRow", above }) : toast(W.refused.tooMany));
  }
}

/** A module alone, in the look; one in a row already is drawn faded, and dragged to move it. */
function chip(id, used) {
  const node = el("span", used ? "chip used" : "chip");
  node.dataset.id = id;
  const runs = S.chips[id];
  // `*` in the footer's own letters: in the page's, an asterisk stands high above the words after it.
  if (id === S.others) {
    const name = el("span", "name");
    name.append(el("span", "star", S.others), ` ${W.others}`);
    node.append(name);
  } else if (runs && runs.length) {
    const drawn = el("span", "runs");
    drawRuns(runs, drawn, false);
    node.append(drawn, el("span", "name", id));
  }
  else node.append(el("span", "name", id));
  wireDrag(node, id);
  return node;
}

/** What is typed in the library's search: the page's own, not saved. */
let query = "";
let searchWired = false;

/** Every module, by its group, as the search finds them; those in a row faded. */
function drawTray() {
  say($("tray-title"), W.library);
  say($("tray-help"), W.libraryHelp);
  $("tray-count").dataset.tip = W.libraryCountHelp;
  const search = $("search");
  search.placeholder = W.search;
  search.setAttribute("aria-label", W.search);
  if (!searchWired) { searchWired = true; search.addEventListener("input", () => { query = search.value; drawChips(); }); }
  drawChips();
}
/**
 * Between two states, the saved footer changes the library only by which modules it draws: a frame that draws the same
 * ones (a moving effect's next step) leaves it as it is.
 */
let trayDrawn; // The modules drawn when the library was last gone through: set there only.
const drawnKey = () => JSON.stringify([...drawnIds()].sort());
function trayFollows() {
  if (drawnKey() !== trayDrawn) drawChips();
}
function drawChips() {
  if (dragging) return;
  trayDrawn = drawnKey();
  const box = $("tray-chips");
  // Every module; in use: in a row, or drawn at `*`.
  const placed = placedIds();
  const drawn = drawnIds();
  const all = S.modules.map((one) => ({ ...one, used: placed.has(one.id) || drawn.has(one.id) }));
  say($("tray-count"), `${all.filter((one) => one.used).length}/${all.length}`);
  const wanted = query.trim().toLowerCase();
  const said = (one) => [one.id, one.help || "", W.groups[one.group] || ""].join(" ").toLowerCase();
  const found = wanted ? all.filter((one) => said(one).includes(wanted)) : all;
  // Drawn again only when what it holds changes: not with every frame of the footer. Only the chips it holds: another
  // module's text changing does not build it again.
  const key = JSON.stringify([found.map((one) => [one.id, one.used, one.group]), found.map((one) => S.chips[one.id] ?? null), all.length]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren();
  for (const group of S.choices.groups) {
    const members = found.filter((one) => one.group === group);
    if (!members.length) continue;
    const section = el("div", "group");
    section.dataset.group = group;
    const chips = el("div", "chips");
    for (const one of members) chips.append(chip(one.id, one.used));
    section.append(el("div", "group-name", W.groups[group]), chips);
    box.append(section);
  }
  if (!found.length) box.append(el("span", "help", W.noMatch));
}

const placedIds = () => new Set(S.rows.flatMap((row) => [...row.left, ...row.right]));
/** The footer as saved: the library is about the saved settings, a look changes only the footer. */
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
  if (!S.sampleData && S.sampled.includes(id) && placedIds().has(id)) return "sampleOff";
  if (placedIds().has(id)) return "noRoom";
  if (id.startsWith("status.") || (gathered(id) && placedIds().has(S.others))) return "noRoom";
  return "notPlaced";
}

/** The color sets shown: all, or those of one mood. The page's own choice, not saved. */
let mood = "all";

function drawPanel() {
  if (unchanged($("panel"), [S.fill, S.join, S.ends, S.fillColor, S.styles, S.palette, S.samples, S.palettes, mood, S.choices, W])) return;
  forgetLookables("panel");
  say($("fill-label"), W.fill);
  say($("fill-help"), W.fillHelp);
  drawFills([null, ...S.choices.fills].map((fill) => [fill, tile(W.fillNames[fill ?? "default"], S.samples.fills[fill ?? "default"], (S.fill ?? null) === fill, { type: "fill", fill })]));
  // Each join as a tile: its name and a sample drawn in it, under whether it keeps two modules separate or connects them.
  say($("join-label"), W.join);
  say($("join-help"), W.joinHelp);
  say($("connected-help"), W.connectedHelp);
  $("joins").setAttribute("aria-label", W.join);
  for (const [group, joins] of Object.entries(S.choices.joins)) {
    say($(`${group}-label`), W.joinGroups[group]);
    $(`joins-${group}`).replaceChildren(...joins.map((join) => tile(W.joinNames[join], S.samples.joins[join], S.join === join, { type: "join", join })));
  }
  // Ends are only on blocks: with none in the footer there is nothing to choose.
  const blocks = hasBlock({}) || Object.values(S.styles).some((style) => style.block && style.block !== "text");
  for (const side of S.choices.endSides) {
    $(`ends-${side}-field`).hidden = !blocks;
    say($(`ends-${side}-label`), W.endsOf[side]);
    say($(`ends-${side}-help`), W.endsHelp[side]);
    $(`ends-${side}`).replaceChildren(...(blocks ? S.choices.ends.map((end) => tile(W.endNames[end], S.samples.ends[side][end], S.ends[side] === end, { type: "ends", side, end })) : []));
  }
  say($("colors-label"), W.colors);
  say($("colors-help"), W.colorsHelp);
  $("moods").replaceChildren(...["all", ...S.choices.moods].map((one) => segment(one === "all" ? W.allMoods : W.moods[one], mood === one, () => { mood = one; drawPanel(); })));
  const shown = S.choices.palettes.filter((palette) => mood === "all" || S.palettes[palette].moods.includes(mood));
  $("palettes").replaceChildren(...shown.map((palette) => tile(palette === "pi" ? W.piTheme : palette, S.samples.palettes[palette], S.palette === palette, { type: "palette", palette }, W.sources[S.palettes[palette].source], S.palettes[palette].ground)));
  checkLook();
}

let fillDrawers; // The drawer of each fill that is a block, and what is in it: made once.
let fillTiles; // The fills' tiles as they stand in the grid.
/** The fills' tiles. One with a drawer stays with it: only the tile in it is made anew, and the others. */
function drawFills(tiles) {
  if (!fillDrawers) {
    fillDrawers = new Map(S.choices.blockFills.map((fill) => [fill, makeColorDrawer(fill)]));
    // They set the same color, so one is open at a time.
    for (const { drawer } of fillDrawers.values()) drawer.button.addEventListener("click", () => { for (const other of fillDrawers.values()) if (other.drawer !== drawer) other.drawer.show(false); });
  }
  const drawerOf = (fill) => fillDrawers.get(fill)?.drawer;
  const nodes = tiles.map(([fill, node]) => {
    const drawer = drawerOf(fill);
    if (!drawer) return node;
    drawer.tile(node, true, W.fillColor);
    return drawer.cell;
  });
  const box = $("fills");
  if (fillTiles) nodes.forEach((node, at) => { if (node !== fillTiles[at]) box.replaceChild(node, fillTiles[at]); });
  else box.replaceChildren(...tiles.flatMap(([fill], at) => (drawerOf(fill) ? [nodes[at], drawerOf(fill).node] : [nodes[at]])));
  fillTiles = nodes;
  for (const one of fillDrawers.values()) one.draw();
}
/** The drawer of the blocks' color under `fill`. A pick there puts that fill in use too. */
function makeColorDrawer(fill) {
  const where = `fill-color-${fill}`;
  const drawer = PageParts.drawer(where);
  const action = (set) => ({ type: "fillColor", fill, set });
  const colorLabel = el("div", "sublabel");
  const picks = PageParts.swatches(S.choices.fillColors);
  const sliders = S.choices.sliders.map((name) => [name, PageParts.slider({
    onMove: (value) => holdLook(action({ [name]: value })),
    onSave: async (value) => {
      const held = lookHeld;
      held.sent = true;
      const saved = await act(action({ [name]: value }));
      releaseLook(held, saved);
      return saved;
    },
    onCancel: () => releaseLook(lookHeld, false),
  })]);
  const restore = el("button", "button");
  restore.type = "button";
  drawer.card.append(colorLabel, picks.node, ...sliders.map(([, one]) => one.node), restore);
  return {
    drawer,
    draw() {
      const words = W.fillColor;
      const samples = S.samples.fillColors[fill];
      const used = S.fill === fill;
      forgetLookables(where);
      const choice = (node, set, inUse) => { delete node.dataset.look; lookable(node, action(set), inUse && used, where); };
      say(colorLabel, words.color);
      picks.set({ label: words.color, labels: { ...W.colorNames, own: words.own }, colors: samples.colors, chosen: S.fillColor.color, wire: (pick, color, chosen) => choice(pick, { color }, chosen) });
      for (const [name, one] of sliders) one.set({ label: words.sliders[name], ...samples.sliders[name] });
      // Each block in its own color: there is nothing to move, and nothing to take back.
      restore.hidden = S.fillColor.color === "own";
      const moved = S.choices.sliders.some((name) => S.fillColor[name] !== 0);
      say(restore, words.restore);
      restore.dataset.tip = words.restoreHelp;
      restore.classList.toggle("muted", !moved);
      restore.setAttribute("aria-disabled", String(!moved));
      delete restore.dataset.look;
      restore.onclick = null;
      if (moved) choice(restore, Object.fromEntries(S.choices.sliders.map((name) => [name, 0])), false);
    },
  };
}

/** Effects, the gap between rows and the space around the text: in the side panel, under Effects. */
function drawSettings() {
  if (unchanged($("switches"), [S.effects, S.rowGap, S.padding, S.choices, W])) return;
  say($("effects-label"), W.effects);
  say($("effects-help"), W.effectsHelp);
  $("switches").replaceChildren(...S.choices.switches.map((name) => switchRow(W.switches[name].label, S.effects[name], (on) => act({ type: "switch", name, on }), W.switches[name].help)));
  $("gap").replaceChildren(switchRow(W.rowGap, S.rowGap, (on) => act({ type: "rowGap", on }), W.rowGapHelp));
  say($("padding-label"), W.padding);
  say($("padding-help"), W.paddingHelp);
  $("paddings").replaceChildren(...S.choices.paddings.map((padding) => segment(String(padding), S.padding === padding, () => act({ type: "padding", padding }))));
}

/** The screen's padding on both sides together: the left one holds each row's remove button. */
const SIDES = 54;

/**
 * The moving line under the input box, column by column in the terminal's colors, while that effect is on. A cell is
 * made per column and kept; each frame colors the line once, with a band per column that shows through the letters.
 */
function drawBorder() {
  const colors = (S.frame && S.frame.border) || [];
  // The bands span the cells, so a band is a share of them: no length to work out in each frame.
  const at = (column) => `${((column * 100) / colors.length).toFixed(4)}%`;
  const bands = colors.length ? `linear-gradient(to right, ${colors.map((color, column) => `${color} ${at(column)} ${at(column + 1)}`).join(", ")})` : "";
  // Both lines of the input box flow, as in the terminal.
  for (const id of ["input-top", "input-line"]) {
    const line = $(id);
    line.classList.toggle("plain", !colors.length);
    if (line.children.length !== colors.length) {
      line.replaceChildren(...colors.map(() => { const cell = el("span", "", "━"); cell.style.width = "var(--cell)"; return cell; }));
      line.style.backgroundSize = `calc(${colors.length} * var(--cell)) 100%`;
    }
    line.style.backgroundImage = bands;
  }
}

/* ---------- The page's own colors ---------- */

// A theme under the pointer or the focus colors the whole page at once, nothing sent; a click saves it. Only the page:
// the footer and the screen it stands on keep their colors.
// A click saves it and the card stays open, as every other choice on the page: the pointer is still on the theme, so
// the page stays in its colors until Pi's state says it is in use.
let themeLook; // The theme looked at in the open card, or undefined.
let painted; // What the page's colors were made from: the theme shown and Pi's colors.
function paintPage() {
  const theme = themeOf(themeLook || S.pageTheme, S.surround);
  const from = JSON.stringify([theme, S.surround]);
  if (from === painted) return;
  painted = from;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(paletteOf(S.surround, theme))) root.style.setProperty(`--${key}`, value);
  root.toggleAttribute("data-light", !theme.dark);
}
function lookAtTheme(name) { themeLook = name; paintPage(); }
const dots = (theme) => { const box = el("span", "theme-dots"); for (const color of [theme["chrome-top"], theme.card, theme.accent]) { const dot = el("span"); dot.style.background = color; box.append(dot); } return box; };
/**
 * A small page in the theme's colors: its ground, a card on it with a line of text and an accent. In solid colors: the
 * page draws no rounded box with a gradient elsewhere, and the browser made the card wait while it got ready to draw one.
 */
function themeMini(theme) {
  const mini = el("span", "theme-mini");
  mini.style.background = theme.chrome;
  const card = el("span", "theme-card");
  card.style.background = theme.card;
  card.style.borderColor = theme.line;
  card.style.boxShadow = `2px 2px 0 ${theme.shade}`;
  const text = el("span", "theme-text");
  text.style.background = theme.text;
  const accent = el("span", "theme-accent");
  accent.style.background = theme.accent;
  card.append(text, accent);
  mini.append(card);
  return mini;
}
let themeTiles = []; // The tiles of the card, as drawn.
function themeTile(name) {
  const button = el("button", name === "auto" ? "theme-tile auto" : "theme-tile");
  button.type = "button";
  button.dataset.theme = name;
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(S.pageTheme === name));
  // Auto shows both: the light one beside the dark one.
  const look = name === "auto" ? el("span", "theme-pair") : themeMini(themeOf(name, S.surround));
  if (name === "auto") look.append(themeMini(S.pageThemes[S.autoThemes.light]), themeMini(S.pageThemes[S.autoThemes.dark]));
  const label = el("span", "theme-label");
  label.append(el("span", "tile-name", W.pageThemeNames[name]));
  if (name === "auto") label.append(el("span", "tile-sub", W.pageThemeAuto));
  button.append(look, label);
  themeTiles.push(button);
  button.onclick = () => act({ type: "pageTheme", theme: name });
  return button;
}
function drawThemes() {
  const button = $("theme");
  if (!unchanged(button, [S.pageTheme, S.surround.dark, W.pageTheme])) {
    button.replaceChildren(dots(themeOf(S.pageTheme, S.surround)), el("span", "", W.pageTheme));
    button.onclick = () => ($("themes").hidden ? openThemes() : closeThemes());
  }
  const list = $("theme-list");
  // Which one is in use changes in place: a tile built again would lose the focus it has.
  for (const tile of themeTiles) tile.setAttribute("aria-checked", String(S.pageTheme === tile.dataset.theme));
  if (unchanged(list, [S.surround.dark, W.pageThemeNames, W.pageThemeKinds, W.pageThemeAuto])) return;
  say($("themes-title"), W.pageTheme);
  say($("themes-help"), W.pageThemeHelp);
  themeTiles = [];
  list.replaceChildren(themeTile("auto"));
  for (const dark of [false, true]) {
    list.append(el("div", "sublabel", W.pageThemeKinds[dark ? "dark" : "light"]));
    const row = el("div", "theme-row");
    for (const name of S.choices.pageThemes) if (name !== "auto" && S.pageThemes[name].dark === dark) row.append(themeTile(name));
    list.append(row);
  }
}
function openThemes() {
  $("themes").hidden = false;
  placeThemes();
  $("theme").setAttribute("aria-expanded", "true");
  const chosen = $("theme-list").querySelector('[aria-checked="true"]');
  if (!chosen) return;
  chosen.focus({ preventScroll: true });
  // In a card that scrolls, the focus is where it can be seen.
  if ($("themes").style.overflowY) chosen.scrollIntoView({ block: "nearest" });
}
/**
 * The card below its button, inside the window: in a narrow window it moves right, up to the window's edge, and
 * narrows; in a short one it scrolls. Only then: a box that cuts what it holds is drawn otherwise.
 */
function placeThemes() {
  const card = $("themes");
  card.style.right = "";
  card.style.width = "";
  card.style.maxHeight = "";
  card.style.overflowY = "";
  const pick = card.parentElement.getBoundingClientRect();
  const width = Math.min(card.offsetWidth, window.innerWidth - 2 * THEMES_EDGE);
  const right = Math.min(window.innerWidth - THEMES_EDGE, Math.max(pick.right, THEMES_EDGE + width));
  if (width < card.offsetWidth) card.style.width = `${width}px`;
  if (right !== pick.right) card.style.right = `${pick.right - right}px`;
  // From where it stands, not where its opening animation has it now.
  const room = window.innerHeight - (pick.top + card.offsetTop) - THEMES_EDGE;
  if (card.offsetHeight > room) { card.style.maxHeight = `${room}px`; card.style.overflowY = "auto"; }
}
const THEMES_EDGE = 12;
function closeThemes() {
  if ($("themes").hidden) return;
  $("themes").hidden = true;
  $("theme").setAttribute("aria-expanded", "false");
  lookAtTheme(undefined);
}
const themeAt = (target) => { const tile = target && target.closest ? target.closest("[data-theme]") : null; return tile ? tile.dataset.theme : undefined; };
// The pointer, the focus, a press and Escape reach the theme card through the page's one listener of each (below and
// in Tips): off the card the saved theme is shown again; a press outside the card or Escape closes it.
const themesOpen = () => Boolean(S) && !$("themes").hidden;
document.addEventListener("focusin", (event) => { if (themesOpen()) lookAtTheme(themeAt(event.target)); });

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

/**
 * The page around the screen in its own theme (`web/themes.ts`), never in the footer's colors: the one chosen, or with
 * Auto the light or the dark one as Pi's theme is.
 */
const themeOf = (name, s) => S.pageThemes[name === "auto" ? S.autoThemes[s.dark ? "dark" : "light"] : name];

/**
 * `s`: what the screen stands on and Pi's colors there; `theme`: the page's own colors. Chips and samples stand on the
 * screen's ground too, so text is measured on it.
 */
function paletteOf(s, theme) {
  const { dark: _dark, ...style } = theme;
  // The page's text stands on the page's colors only. What stands on the screen's ground (the footer, chips, samples,
  // the marks on modules) takes the `pi-` colors, measured there: the page's theme can be light on a dark Pi.
  const field = mix(style.card, style.chrome, 0.5);
  const grounds = [style.chrome, style["chrome-top"], style.card, style.hover, field];
  const accent = ink(style.accent, grounds, 3);
  return {
    ...style,
    field,
    ground: s.ground,
    "pi-accent": ink(style.accent, [s.ground], 3),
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
 * never smaller than `SMALLEST` pixels: a window too narrow for that scrolls the footer sideways. Measured as the cells
 * are drawn (`quantize`): a cell a whole number of the screen's pixels wide, so the columns are as wide as drawn.
 */
const SMALLEST = 10;
let screenCells; // What the screen's cells were last measured as: when it changes, every drawing in it is drawn again.
function fitScreen() {
  const screen = $("screen");
  const columns = S.width;
  const room = screen.clientWidth - SIDES;
  let scale = 1;
  screen.style.setProperty("--scale", String(scale));
  let cells = FooterCells.quantize(screen);
  const least = Math.min(1, SMALLEST / cells.size);
  // A cell rounds to whole pixels, up as well as down: a smaller font is tried until the columns fit, or the letters are
  // as small as they may be.
  // Compared in the screen's whole pixels: a cell in CSS pixels is a fraction, a hair over in a computer's numbers.
  for (let tries = 0; tries < 32 && columns * cells.cellDev > room * cells.dpr && scale > least; tries += 1) {
    const most = Math.max(1, Math.floor((room * cells.dpr) / columns));
    scale = Math.max(least, Math.min(scale * 0.999, (scale * (most + 0.45)) / (cells.advance * cells.dpr)));
    screen.style.setProperty("--scale", String(scale));
    cells = FooterCells.quantize(screen);
  }
  screen.style.setProperty("--cell", `${cells.cell}px`);
  screen.style.setProperty("--row-height", `${cells.line}px`);
  screen.style.setProperty("--columns", String(columns));
  const measured = `${cells.dpr} ${cells.size} ${cells.cellDev} ${cells.lineDev}`;
  if (measured !== screenCells) { screenCells = measured; repaintAll(); }
}
/**
 * The cells measured again and every drawing drawn again with them: the window changed, or the screen's resolution
 * (the window moved to another screen, the page zoomed), or the font came.
 */
function relayout() {
  if (S) fitScreen();
  repaintAll();
}
let resizing;
window.addEventListener("resize", () => { clearTimeout(resizing); resizing = setTimeout(() => { if (S) { relayout(); placeHeld(); } if (themesOpen()) placeThemes(); }, 60); });
/** The screen's resolution as it is now, followed: it says only when it stops being this one. */
let resolution;
function followResolution() {
  if (resolution) resolution.removeEventListener("change", resolutionChanged);
  resolution = matchMedia(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`);
  resolution.addEventListener("change", resolutionChanged);
}
function resolutionChanged() { followResolution(); relayout(); }
followResolution();
// The page's letters come in after it is first drawn: once they are there, the cells are measured in them.
document.fonts.ready.then(relayout);

/* ---------- Dragging ---------- */

/**
 * How long a finger holds still on a module before it drags it. Before that, a finger that moves is scrolling the page,
 * so a swipe that starts on a module or a chip still scrolls (as SortableJS's `delayOnTouchOnly`). A mouse or a pen
 * drags at once.
 */
const HOLD_MS = 250;
/** How far a press may move and still be a click, or a finger still be holding. */
const STILL_PX = 5;

function wireDrag(node, id) {
  // From the keyboard too: Tab to a module, Enter or Space opens its own page.
  node.tabIndex = 0;
  node.setAttribute("role", "button");
  node.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openInspector(id); } });
  // Pointer events cannot keep the browser from scrolling once a finger moves; a touch event can. A finger that
  // started a drag moves the module, not the page. The listener is on the module, which the moves of a touch go to.
  node.addEventListener("touchmove", (event) => { if (dragging && event.cancelable) event.preventDefault(); }, { passive: false });
  // A long press opens no menu while it drags.
  node.addEventListener("contextmenu", (event) => { if (pressing) event.preventDefault(); });
  node.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    // One press at a time, from the press on: a new one, from any pointer, ends the one before it, which drops nothing.
    // The page may never have been told the old one was let go (outside the window, in another app), so it cannot
    // wait for that.
    if (pressing) { pressing.stop(); if (dragging) endDrag(false); }
    down.preventDefault();
    const start = { x: down.clientX, y: down.clientY };
    const finger = down.pointerType === "touch";
    // A finger may drag only once it has held still; a mouse or a pen may at once.
    let held = !finger;
    // The drag has begun; and the pointer has gone from where it pressed, so a release drops.
    let moved = false;
    let went = false;
    let hold;
    // The pointer that pressed: another one (a mouse beside a finger) neither moves nor ends this drag.
    const mine = (event) => event.pointerId === down.pointerId;
    const stop = () => {
      clearTimeout(hold);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (pressing === press) pressing = undefined;
    };
    const press = { pointerId: down.pointerId, stop };
    pressing = press;
    const begin = (x, y) => { moved = true; beginDrag(node, id); dragging.stop = stop; dragTo(x, y); };
    if (finger) hold = setTimeout(() => { held = true; begin(start.x, start.y); }, HOLD_MS);
    const move = (event) => {
      if (!mine(event)) return;
      // No button down any more: it was let go where the page was not told, outside the window. Nothing is dropped.
      if (!(event.buttons & 1)) { stop(); if (moved) endDrag(false); return; }
      const far = Math.hypot(event.clientX - start.x, event.clientY - start.y) >= STILL_PX;
      // A finger that moves before it has held: the page scrolls, and this press is no click and no drag.
      if (!held) { if (far) stop(); return; }
      went ||= far;
      if (!moved && !far) return;
      if (!moved) begin(event.clientX, event.clientY); else dragTo(event.clientX, event.clientY);
    };
    const up = (event) => {
      if (!mine(event)) return;
      stop();
      // A press the browser took back (pointercancel) is no click; a finger that held and let go where it was drops
      // nothing, and is no click either.
      if (moved) endDrag(event.type === "pointerup" && went); else if (event.type === "pointerup") openInspector(id);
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
  else if ((S.chips[id] || []).length) drawRuns(S.chips[id], ghost, false);
  if (!ghost.childNodes.length) ghost.textContent = id;
  document.body.append(ghost);
  for (const one of document.querySelectorAll(`.mod[data-id="${CSS.escape(id)}"]`)) one.classList.add("picked");
  node.classList.add("picked");
  // From the library: dropped back on it, it stays as it was.
  dragging = { id, ghost, target: undefined, caret: undefined, drawn: drawnNow(), fromTray: Boolean(node.closest && node.closest(".tray")) };
  // In the footer, the module is drawn fainter where it was, until it is dropped.
  repaintRows(id);
  document.body.style.cursor = "grabbing";
  // A module taken from the library, in a window too short to hold the footer in view: the footer comes back into view,
  // out from under the bar. One taken from the footer is in view already, and the page stays where it is.
  if (!document.documentElement.classList.contains("held") && !$("screen").contains(node)) $("screen").scrollIntoView({ block: "nearest" });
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
  const row = dragging.drawn.rows[index];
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
  const { id, ghost, target, stop, drawn, fromTray } = dragging;
  // Ended here or by a state: the pointer's moves and release are no longer this drag's.
  if (stop) stop();
  clearTarget();
  ghost.remove();
  dragging = undefined;
  document.body.style.cursor = "";
  for (const node of document.querySelectorAll(".picked")) node.classList.remove("picked");
  // What came while it lasted: the rows and the library, from the last frame and state; a row that did not change, as
  // opaque as before the drag.
  drawFrame();
  repaintRows(id);
  drawChips();
  if (!dropped || !target) return;
  if (!target.tray && S.frame.seq !== undefined) return;
  const placed = S.rows.some((row) => row.left.includes(id) || row.right.includes(id));
  if (target.tray) {
    if (fromTray) return;
    if (placed) act({ type: "takeOut", id }, W.movedOut);
    // A status text or another extension's item at `*` is in no row: to have it not shown, it is hidden.
    else if (gathered(id) && !S.hide.includes(id)) act({ type: "show", id, shown: false }, W.movedOut);
    return;
  }
  // With the row it was aimed at: the drag ends when the rows change here, and Pi refuses it when that row changed there.
  act({ type: "move", id, row: target.row, side: target.side, index: target.index, aimed: drawn.keys[target.row] });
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
  // A module's choices closed: back to Style, as their button says. With none open (a drag begins), the page shown stays.
  if (open) sideTab = "style";
  open = undefined;
  inspectorKey = undefined;
  contrastNode = undefined;
  drawSide();
  for (const node of document.querySelectorAll(".mod.open")) node.classList.remove("open");
}
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  // The question is on top, and the browser closes it: nothing behind it goes with it.
  if ($("unreadable").open) return;
  // The theme card is on top: Escape closes it alone, and the focus goes back to its button.
  if (themesOpen()) { closeThemes(); $("theme").focus(); return; }
  if (open) closeInspector();
  setLook(undefined);
});

/**
 * Drawn again only when what it shows changes: rebuilt with every state Pi sends, a button under a
 * press was replaced before it was let go, and the press was lost.
 */
let inspectorKey;
function drawInspector() {
  const { id } = open;
  const box = $("inspector");
  const key = JSON.stringify([id, S.styles[id], S.modules.find((one) => one.id === id), S.fill, S.hide.includes(id), S.unreadable.includes(id), notDrawnWhy(id) === "notPlaced", S.choices, W, variants]);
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
  const contrastField = field(W.contrast, W.contrastHelp, contrastNode);
  if (S.unreadable.includes(id) && style.text) {
    const adjust = el("button", "button adjust", W.unreadable.adjust);
    adjust.type = "button";
    adjust.dataset.tip = W.unreadable.adjustHelp;
    adjust.onclick = () => makeReadable([{ id, color: style.text }]);
    contrastField.append(adjust);
  }
  box.append(contrastField);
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
  box.append(el("div", "label", label));
  if (help) box.append(el("p", "help", help));
  box.append(body);
  return box;
}

/**
 * Whether the module has a block now, as the footer decides it (`blockOf`): its own, else the footer's fill, else
 * the join's: one that connects blocks gives one. With no style of its own: whether the footer gives blocks.
 */
const hasBlock = (style) => {
  const chosen = style.block ?? S.fill;
  return chosen ? chosen !== "text" : S.choices.joins.connected.includes(S.join);
};

/** The module's block: the footer's, text only, a soft one or a solid one, each drawn by Pi. */
function blockCells(id, style) {
  const cells = el("div", "cells four");
  cells.append(cell(W.asFooter, variants && variants.blocks.default, !style.block, () => act({ type: "block", id, block: null })));
  for (const fill of S.choices.fills) cells.append(cell(W.fillNames[fill], variants && variants.blocks[fill], style.block === fill, () => act({ type: "block", id, block: fill })));
  return cells;
}

/** The lowest contrast of the open module's letters on what they stand on, in the footer as drawn now; its ends and arrows are not letters (`edge`). */
let contrastNode;
function drawContrast() {
  if (!contrastNode || !open) return;
  const ground = ((S.frame && S.frame.surround) || S.surround).ground;
  const runs = S.frame.rows.flat().filter((run) => run.id === open.id && !run.edge && run.fg && run.text.trim());
  const lowest = runs.length ? Math.min(...runs.map((run) => contrast(run.fg, run.bg || ground))) : undefined;
  say(contrastNode, lowest === undefined ? "–" : `${lowest.toFixed(1)}:1`);
}

function cell(name, runs, checked, onPick, className = "cell") {
  const button = el("button", className);
  button.type = "button";
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(checked));
  const drawn = el("span", "drawn");
  if (runs && runs.length) drawRuns(runs, drawn, false); else drawn.textContent = "·";
  button.append(drawn, el("span", "", name));
  // The chosen one again is sent too, as with the other choices: Pi answers that nothing changed.
  button.onclick = () => onPick();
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
      choices.append(segment(effect === null ? W.asFooter : W.effectNames[effect], (levels[level] || null) === effect, () => act({ type: "level", id, level, effect })));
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
      choices.append(segment(label, (own[name] ?? null) === on, () => act({ type: "stateEffect", id, name, on })));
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
  // In strips of solid colors, as in the drawer: white to the hue across, and over it nothing to black down.
  const across = PageParts.strip();
  const down = PageParts.strip("down", 75);
  down.set(["transparent", "#000"]);
  sv.append(across.node, down.node, svKnob);
  const hue = el("div", "hue");
  const hueKnob = el("span", "knob");
  const hues = PageParts.strip();
  hues.set(["#f00", "#ff0", "#0f0", "#0ff", "#00f", "#f0f", "#f00"]);
  hue.append(hues.node, hueKnob);
  const row = el("div", "hex-row");
  const swatch = el("span", "swatch");
  const input = el("input", "hex");
  input.spellcheck = false;
  input.maxLength = 7;
  input.setAttribute("aria-label", W.any);
  row.append(swatch, input);
  const paint = () => {
    const hex = hexOf(h, s, v);
    across.set(["#fff", `hsl(${h}, 100%, 50%)`]);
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
document.addEventListener("pointerdown", (event) => {
  hideTip();
  tipKey = undefined;
  if (themesOpen() && !(event.target.closest && event.target.closest(".theme-pick"))) closeThemes();
});
// Any scroll moves what the tip points at: it goes at once, and comes back only when the pointer moves again. Scroll
// events do not bubble, so they are caught on the way down, from the page and from each scroll area in it.
document.addEventListener("scroll", () => { hideTip(); tipKey = undefined; }, { capture: true, passive: true });

/** How far a node's hard shadows reach below it: the shadow is part of what the eye sees as the node. */
function dropOf(node) {
  let most = 0;
  for (const shadow of getComputedStyle(node).boxShadow.split(/,(?![^(]*\))/)) {
    if (shadow.includes("inset")) continue;
    const lengths = (shadow.match(/-?[\d.]+px/g) || []).map(parseFloat);
    if (lengths.length >= 2) most = Math.max(most, lengths[1] + (lengths[2] || 0) + (lengths[3] || 0));
  }
  return most;
}
/** The space between a tip and what it is about, as seen: from the outline and shadow of each, not their boxes. */
const TIP_GAP = 10;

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
    const note = why === "hidden" ? W.hiddenNote : why === "noRoom" ? W.noRoomNote : why === "sampleOff" ? W.sampleOffNote : why === "others" ? W.othersNote : S.untrusted.includes(id) ? W.untrustedNote : S.sampled.includes(id) ? W.sampleNote : undefined;
    if (note) tip.append(el("div", "tip-note", note));
  } else tip.append(el("div", "tip-help", node.dataset.tip));
  tip.hidden = false;
  // A button in a group is drawn inside the group's outline: the tip keeps clear of that outline, above or below it,
  // and is centered on the button itself.
  const frame = node.closest(".segmented") || node;
  const rect = frame.getBoundingClientRect();
  const own = node.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight + dropOf(tip);
  const left = Math.min(window.innerWidth - width - 8, Math.max(8, own.left + own.width / 2 - width / 2));
  const above = rect.top - TIP_GAP - height;
  const top = above >= 8 ? above : rect.bottom + dropOf(frame) + TIP_GAP;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
function hideTip() { clearTimeout(tipTimer); $("tip").hidden = true; }
