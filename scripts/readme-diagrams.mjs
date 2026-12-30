// The diagrams of the READMEs, as HTML that `readme-images.mjs` shoots: the look of the demo, 846 CSS pixels wide, the
// width of a README on GitHub. What they hold to:
//
// - One diagram answers one question. What needs more words is in the README beside it.
// - A line is short and goes to the next shape only: none passes another or a label. What ends the way is beside its step.
// - A color has one meaning in all of them, and a word or a sign says it too: mint is allowed or done, coral is blocked,
//   yellow is up to you.
// - A dashed edge is a part that can be missing, off by default or of another extension, and says which.

/** The width of a diagram; a README's column on GitHub is as wide. */
export const WIDTH = 846;

const icon = (path) => `<svg class="i" viewBox="0 0 16 16">${path}</svg>`;
export const ICON = {
  yes: icon('<path d="M3 8.6 6.6 12 13 4.6"/>'),
  no: icon('<path d="M4 4 12 12M12 4 4 12"/>'),
  ask: icon('<path d="M5 5.6a3 3 0 1 1 4.4 2.6C8.4 8.7 8 9.2 8 10.2M8 13.6v.1"/>'),
  same: icon('<path d="M3 5.8h10M3 10.2h10"/>'),
  again: icon('<path d="M13.4 8a5.4 5.4 0 1 1-1.7-3.9M13.6 1.6v3.2h-3.2"/>'),
  shield: icon('<path d="M8 1.6 13.4 3.4V8c0 3.2-2.2 5.4-5.4 6.6C4.8 13.4 2.6 11.2 2.6 8V3.4Z"/>'),
  person: icon('<circle cx="8" cy="5" r="2.9"/><path d="M2.6 14c.5-3 2.6-4.4 5.4-4.4s4.9 1.4 5.4 4.4"/>'),
  file: icon('<path d="M3.4 1.8h5.8l3.4 3.4v9H3.4ZM9 2v3.4h3.4"/>'),
  computer: icon('<path d="M3 3h10v7.4H3ZM1.2 13.4h13.6"/>'),
  cloud: icon('<path d="M4.6 12.8a3 3 0 0 1-.4-6 4 4 0 0 1 7.7.7 2.7 2.7 0 0 1-.3 5.3Z"/>'),
  note: icon('<path d="M6 12.2V3.4l7-1.4v8.6"/><circle cx="4.2" cy="12.2" r="1.8" fill="currentColor"/><circle cx="11.2" cy="10.6" r="1.8" fill="currentColor"/>'),
  window: icon('<path d="M1.8 3h12.4v10H1.8ZM2 6.4h12"/>'),
  bell: icon('<path d="M3 11.6h10c-1-1-1.4-2-1.4-4.2a3.6 3.6 0 0 0-7.2 0c0 2.2-.4 3.2-1.4 4.2ZM7 14.2h2"/>'),
  command: icon('<path d="M3 4.4 6.6 8 3 11.6M8.4 12h4.8"/>'),
};
const PI = '<b class="pi">π</b>';

/** An arrow to the next shape, `length` long. */
function arrow(to, length) {
  const [w, h] = to === "down" ? [16, length] : [length, 16];
  const path = { right: `M2 8H${w - 4}M${w - 10} 2.5 ${w - 3.5} 8l-6.5 5.5`, left: `M${w - 2} 8H4M10 2.5 3.5 8l6.5 5.5`, down: `M8 2V${h - 4}M2.5 ${h - 10} 8 ${h - 3.5}l5.5-6.5` }[to];
  return `<svg class="arrow" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${path}"/></svg>`;
}
export const number = (at) => `<b class="n">${at}</b>`;
/** The arrow between two cards side by side, in a column of its own. */
export const go = (to, place) => `<div class="go"${place ? ` style="grid-area:${place}"` : ""}>${arrow(to, 32)}</div>`;
/** What an answer leads to: the answer, then the end it has, in the end's color. */
const end = (when, kind, said) => `<span class="pill end"><span>${when}</span><span class="${kind}">${ICON[{ runs: "yes", blocked: "no", asks: "ask" }[kind]]}${said}</span></span>`;
/** A step of a way down: its question, and why it can be missing (`missing`). */
const step = (at, name, question, { missing, kind = "" } = {}) => `<div class="card step ${missing ? "missing" : ""} ${kind}">${number(at)}<div><h2>${name}</h2><p>${question}</p></div>${missing ? `<span class="sticker">${missing}</span>` : ""}</div>`;
/** The way down from a step to the next one, with the answer that leads there. */
const down = (why = "") => `<div class="down">${arrow("down", 38)}<span>${why}</span></div>`;
/** Two of the demo's soft circles behind the diagram: [color, place and size]. */
export const blobs = (...given) => given.map(([color, place]) => `<i class="blob" style="background:rgba(${color});${place}"></i>`).join("");

const CSS = `
@font-face { font-family: Drawn; font-weight: 500; src: local("MapleMono-NF-CN-Medium"), local("MapleMono-NF-Medium"); }
@font-face { font-family: Drawn; font-weight: 700; src: local("MapleMono-NF-CN-Bold"), local("MapleMono-NF-Bold"); }
@font-face { font-family: Drawn; font-weight: 800; src: local("MapleMono-NF-CN-ExtraBold"), local("MapleMono-NF-ExtraBold"); }
:root { --ink: #1E2433; --soft: #4E5873; --mint: #2DD4BF; --coral: #FB7185; --violet: #8B5CF6; --yellow: #FBBF24; --edge: #DCE2EE; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: transparent; }
#shot { position: relative; width: ${WIDTH}px; padding: 28px; overflow: hidden; border-radius: 26px; background: linear-gradient(155deg, #FFFDF7 10%, #EAF4FF 90%); box-shadow: inset 0 0 0 2px var(--edge); color: var(--ink); font: 500 16px/1.4 Drawn, monospace; font-variant-ligatures: none; -webkit-font-smoothing: antialiased; }
#shot > * { position: relative; }
#shot > .blob { position: absolute; width: 280px; height: 280px; border-radius: 50%; }
.i { width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.end .i, .sticker .i { width: 16px; height: 16px; stroke-width: 2.6; }
.arrow { display: block; flex: none; fill: none; stroke: var(--ink); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.n { display: grid; place-items: center; flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--ink); color: #fff; font-weight: 800; line-height: 1; }
.pi { font-weight: 800; font-size: 20px; line-height: 1; color: var(--violet); }
.card { background: #fff; border: 3px solid var(--ink); border-radius: 18px; box-shadow: 0 5px 0 var(--ink); }
.pill { display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 16px; border: 3px solid var(--ink); border-radius: 99px; background: #fff; box-shadow: 0 4px 0 var(--ink); font-weight: 700; white-space: nowrap; }
.end { padding: 0; gap: 0; overflow: hidden; }
.end > * { display: flex; align-items: center; gap: 6px; height: 100%; padding: 0 12px; }
.end > * + * { border-left: 3px solid var(--ink); }
.sticker { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border: 2.5px solid var(--ink); border-radius: 99px; background: #fff; font-weight: 700; font-size: 13.5px; white-space: nowrap; }
.part { padding: 16px; background: rgba(255, 255, 255, .62); border-radius: 22px; box-shadow: inset 0 0 0 2px var(--edge); }
.part + .part { margin-top: 16px; }
.part > h2 { align-self: start; justify-self: start; height: 32px; padding: 0 14px; border-radius: 99px; background: var(--ink); color: #fff; font-size: 16px; line-height: 32px; font-weight: 700; }
.said { display: flex; align-items: center; gap: 12px; min-height: 66px; padding: 6px 12px; font-weight: 700; line-height: 1.35; }
.said small { display: block; font-size: 15px; font-weight: 500; color: var(--soft); }
.go { display: grid; place-items: center; }
.step { position: relative; display: flex; align-items: center; gap: 14px; min-height: 76px; padding: 8px 16px; }
.step h2 { font-size: 19px; line-height: 1.25; font-weight: 800; } .step p { font-size: 15.5px; color: var(--soft); }
.step .sticker { position: absolute; left: 10px; top: -15px; }
.down { display: flex; align-items: center; gap: 10px; height: 52px; padding: 6px 0 0 calc(50% - 8px); font-size: 15px; font-weight: 700; color: var(--soft); white-space: nowrap; }
.missing + .side + .down { padding-top: 0; }
.start { justify-self: center; }
.foot { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 22px; font-size: 15px; }
code { font: inherit; font-weight: 700; color: #92580A; white-space: nowrap; }
.missing { border-style: dashed; box-shadow: none; }
.runs { background: var(--mint); } .blocked { background: var(--coral); } .asks { background: var(--yellow); }
:is(.runs, .asks) :is(p, small, code) { color: inherit; }
`;

/** Before a tool runs: one way down through both extensions; blocked is on the left, runs on the right. */
function beforeATool() {
  const row = (card, no, yes) => `<div class="side left">${no ? end(no, "blocked", "Blocked") + arrow("left", 28) : ""}</div>${card}<div class="side">${yes ? arrow("right", 28) + end(yes, "runs", "Runs") : ""}</div>`;
  return `<style>
    .steps { display: grid; grid-template-columns: minmax(0, 1fr) 336px minmax(0, 1fr); align-items: center; }
    .side { grid-column: 3; display: flex; align-items: center; gap: 6px; padding-left: 8px; } .left { grid-column: 1; justify-content: flex-end; padding: 0 8px 0 0; }
    .step, .down, .start { grid-column: 2; }
    </style>${blobs(["251,113,133,.12", "left:-90px;top:-110px"], ["45,212,191,.14", "right:-100px;bottom:-90px"])}
    <div class="steps">
      <span class="pill start">Pi wants to use a tool</span>${down()}
      ${row(step(1, "Tool set", "Is the tool in it?", { missing: "needs Toolsets" }), "no")}${down("yes, or not installed")}
      ${row(step(2, "Rules", "Do they allow or deny it?"), "deny", "allow")}${down("neither")}
      ${row(step(3, "Sandbox", "Can the command run in it?", { missing: "off by default" }), "", "yes")}${down("no, or off")}
      ${row(step(4, "Approve for me", "Does your model allow it?", { missing: "off by default" }), "no", "yes")}${down("off, or no answer")}
      ${row(step(5, "You", "Pi asks you", { kind: "asks" }), "deny", "allow")}
    </div>
    <p class="foot">${ICON.again}<span><b>Always allow</b> is saved as a rule. Next time, step 2 allows it.</span></p>`;
}

/** A question, then the same command later: who does what in three columns, and the numbers say the order. */
function askedOnce() {
  const said = (place, at, html, kind = "") => `<div class="card said ${kind}" style="grid-area:${place}">${number(at)}<p>${html}</p></div>`;
  return `<style>
    .who, .part { display: grid; grid-template-columns: 188px 42px 176px 42px 1fr; }
    .who { padding: 0 16px; justify-items: center; margin-bottom: 14px; }
    .part { grid-template-rows: 34px 1fr 1fr; row-gap: 16px; } .part > h2 { grid-area: 1 / 1 / 2 / 4; }
    .part > .sticker { grid-area: 1 / 5; justify-self: center; align-self: center; height: 30px; background: #EDE6FF; }
    .question { position: relative; padding: 14px 12px 12px; grid-area: 2 / 5 / 4 / 6; } .question .n { position: absolute; left: -15px; top: -13px; }
    .question h3 { font-size: 15.5px; font-weight: 800; padding: 0 10px; white-space: nowrap; } .question > code { display: block; padding: 0 10px; margin-bottom: 6px; }
    .question li { list-style: none; padding: 3px 10px; font-size: 14.5px; white-space: nowrap; } .question .chosen { background: var(--yellow); border-radius: 9px; font-weight: 700; }
    .none { display: grid; place-items: center; grid-area: 2 / 5 / 4 / 6; border-radius: 18px; background: rgba(203, 212, 230, .38); color: var(--soft); font-weight: 700; }
    </style>${blobs(["139,92,246,.11", "left:-110px;bottom:-110px"], ["251,191,36,.16", "right:-90px;top:-120px"])}
    <div class="who">
      <span class="pill" style="grid-column:1">${PI}Pi</span>
      <span class="pill" style="grid-column:3">${ICON.shield}Permissions</span>
      <span class="pill asks" style="grid-column:5">${ICON.person}You</span>
    </div>
    <section class="part"><h2>The first time</h2>
      ${said("2/1", 1, "Wants to run<br><code>npm test</code>")}${go("right", "2/2")}
      ${said("2/3", 2, "No rule<br>covers it")}${go("right", "2/4")}
      <span class="sticker missing">${ICON.note}With Notifier: a notification</span>
      <div class="card question">${number(3)}<h3>Pi wants to run a command</h3><code>$ npm test</code>
        <ul><li>Allow once</li><li>Allow for this session</li><li class="chosen">Always allow in this project</li><li>Deny</li></ul></div>
      ${go("left", "3/4")}${said("3/3", 4, "Saves it<br>as a rule")}
      ${go("left", "3/2")}${said("3/1", 5, "<code>npm test</code><br>runs", "runs")}
    </section>
    <section class="part"><h2>Later, in the same project</h2>
      ${said("2/1", 1, "Wants to run<br><code>npm test</code>")}${go("right", "2/2")}
      ${said("2/3/4/4", 2, "Your rule<br>allows it")}
      ${go("left", "3/2")}${said("3/1", 3, "<code>npm test</code><br>runs", "runs")}
      <div class="none">No question</div>
    </section>`;
}

/** What Permissions looks at, in order: the first yes ends the way. */
function howPermissionsDecides() {
  const row = (card, kind, said) => `${card}<div class="side">${arrow("right", 28)}${end("yes", kind, said)}</div>`;
  return `<style>
    .steps { display: grid; grid-template-columns: 494px 1fr; align-items: center; }
    .side { display: flex; align-items: center; gap: 6px; padding-left: 8px; } .step, .down, .start { grid-column: 1; }
    .down { height: 46px; }
    </style>${blobs(["251,113,133,.12", "right:-90px;top:-120px"], ["45,212,191,.14", "left:-110px;bottom:-110px"])}
    <div class="steps">
      <span class="pill start">Pi wants to use a tool</span>${down()}
      ${row(step(1, "Is it protected or denied?", "It uses a file with passwords or keys, a blocked folder, or something that you deny"), "blocked", "Blocked")}${down("no")}
      ${row(step(2, "Is it a dangerous command?", "Such as a recursive removal or a force push"), "asks", "Asks every time")}${down("no")}
      ${row(step(3, "Is it something to ask about?", "It changes protected configuration, or one of your rules says ask"), "asks", "Asks you")}${down("no")}
      ${row(step(4, "Is all of it allowed?", "By your rules, or as a file tool or a known file command in folders that Pi can use"), "runs", "Runs")}${down("no")}
      <span class="pill start">The permission mode decides</span>
    </div>`;
}

/** From an event to what reaches you; one of another extension passes its adapter first. */
function howAnEventIsSent() {
  const way = (picture, name, missing) => `<li class="pill ${missing ? "missing" : ""}">${picture}${name}</li>`;
  return `<style>
    .ways { display: grid; grid-template-columns: 200px 30px 172px 30px 136px 30px 1fr; grid-template-rows: 1fr 1fr; row-gap: 22px; }
    .ways .said { min-height: 104px; } .tall { flex-direction: column; justify-content: center; text-align: center; }
    .said .i { width: 28px; height: 28px; } .said .pi { font-size: 34px; line-height: 28px; margin-top: -8px; }
    li small { display: block; margin: 2px 0 -6px 14px; font-size: 14px; font-weight: 700; color: var(--soft); }
    ul { grid-area: 1 / 7 / 3 / 8; display: flex; flex-direction: column; justify-content: space-between; } li { list-style: none; } li.pill { padding: 0 12px; }
    </style>${blobs(["139,92,246,.11", "left:-110px;top:-130px"], ["251,191,36,.16", "right:-100px;bottom:-130px"])}
    <div class="ways">
      <div class="card said" style="grid-area:1/1/2/4">${PI}<p>Pi finishes, stops with an error, or asks you something</p></div><div class="go" style="grid-area:1/4">${arrow("right", 26)}</div>
      <div class="card said missing" style="grid-area:2/1"><p>Another extension sends an event</p></div><div class="go" style="grid-area:2/2">${arrow("right", 26)}</div>
      <div class="card said" style="grid-area:2/3"><p>Adapter<small>which notification the event is</small></p></div><div class="go" style="grid-area:2/4">${arrow("right", 26)}</div>
      <div class="card said tall" style="grid-area:1/5/3/6">${ICON.note}<p>Notifier<small>your settings for this event</small></p></div><div class="go" style="grid-area:1/6/3/7">${arrow("right", 26)}</div>
      <ul>${way(ICON.window, "Notification")}${way(ICON.note, "Sound")}<li><small>off by default</small></li>${way(ICON.bell, "Terminal bell", true)}${way(ICON.command, "Your command", true)}</ul>
    </div>`;
}

/** What a sync does with a file on both sides, by which side changed it. */
function howASyncDecides() {
  const side = (is) => `<div class="file ${is === "changed" ? "changed" : ""}">${ICON.file}${is}</div>`;
  const row = (here, sign, there, ...does) => `${side(here)}<div class="go">${sign}</div>${side(there)}<div class="go">${arrow("right", 28)}</div><div class="does">${does.map(([kind, name, more]) => `<div class="card said ${kind}"><p>${name}${more ? `<small>${more}</small>` : ""}</p></div>`).join("")}</div>`;
  return `<style>
    .rows { display: grid; grid-template-columns: 158px 62px 158px 50px 1fr; align-items: center; row-gap: 20px; }
    .rows > .pill { justify-self: center; } .does { display: grid; gap: 12px; } .does .said { min-height: 56px; padding: 8px 16px; }
    .file { display: flex; align-items: center; justify-content: center; gap: 8px; height: 56px; border: 3px solid var(--ink); border-radius: 14px; background: #fff; font-weight: 700; color: var(--soft); } .file .i { color: var(--ink); }
    .changed { background: #DDD0FE; color: var(--ink); box-shadow: 0 4px 0 var(--ink); }
    </style>${blobs(["56,189,248,.13", "left:-110px;bottom:-120px"], ["251,191,36,.16", "right:-90px;top:-130px"])}
    <div class="rows">
      <span class="pill" style="grid-column:1">${ICON.computer}Here</span><span class="pill" style="grid-column:3">${ICON.cloud}Location</span><span class="pill" style="grid-column:5">${ICON.again}What a sync does</span>
      ${row("same", ICON.same, "same", ["", "Nothing to copy"])}
      ${row("changed", arrow("right", 40), "not changed", ["runs", "Copies it to the location"])}
      ${row("not changed", arrow("left", 40), "changed", ["runs", "Copies it here", "The old file goes to the trash"])}
      ${row("changed", ICON.no, "changed", ["asks", "You choose which copy to keep"], ["runs", "Combines Pi's settings.json", "Asks only about a field that both sides changed differently"])}
    </div>`;
}

/** One session, continued on another computer and back. */
function twoComputers() {
  const said = (at, html) => `<div class="card said">${at ? number(at) : ICON.cloud}<p>${html}</p></div>`;
  return `<style>
    .who, .part { display: grid; grid-template-columns: 1fr 42px 176px 42px 1fr; }
    .who { padding: 0 16px; justify-items: center; margin-bottom: 14px; } .who :nth-child(2) { grid-column: 3; } .who :nth-child(3) { grid-column: 5; }
    .part { row-gap: 14px; } .part > h2 { grid-column: 1 / 6; } .said { min-height: 92px; }
    </style>${blobs(["45,212,191,.14", "left:-110px;top:-130px"], ["139,92,246,.11", "right:-100px;bottom:-120px"])}
    <div class="who"><span class="pill">${ICON.computer}Computer A</span><span class="pill">${ICON.cloud}Location</span><span class="pill">${ICON.computer}Computer B</span></div>
    <section class="part"><h2>Continue on computer B</h2>
      ${said(1, "Sync sends the session after each turn")}${go("right")}${said(0, "Keeps the session")}${go("right")}${said(2, "<code>/sync continue</code><small>You choose the session and continue</small>")}
    </section>
    <section class="part"><h2>Back on computer A</h2>
      ${said(4, "<code>ctrl+alt+c</code><small>opens it, once a sync finds the new messages</small>")}${go("left")}${said(0, "Has the new messages")}${go("left")}${said(3, "Sync sends the session after each turn")}
    </section>`;
}

/** What each tool set of the package leaves Pi, then the two ways a read-only set keeps commands to reading. */
function whatPiCanUse() {
  const cell = (name, more, kind = "") => `<div class="card said ${kind}">${kind ? ICON.no : ICON.yes}<p>${name}${more ? `<small>${more}</small>` : ""}</p></div>`;
  return `<style>
    .sets { display: grid; grid-template-columns: 112px repeat(3, 1fr); gap: 16px 14px; align-items: stretch; padding: 0 16px; margin-bottom: 24px; }
    .sets .pill { justify-self: center; } .sets > b { align-self: center; } .sets .said { min-height: 72px; } .sets .said small { font-size: 14.5px; }
    .part { display: grid; grid-template-columns: 250px 42px minmax(0, 1fr); row-gap: 22px; align-items: center; } .part > h2 { grid-column: 1 / 4; }
    .part .said { position: relative; padding: 8px 16px; } .part .said .sticker { position: absolute; left: 10px; top: -15px; }
    .ends { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
    </style>${blobs(["139,92,246,.11", "left:-110px;bottom:-120px"], ["45,212,191,.14", "right:-90px;top:-130px"])}
    <div class="sets">
      <span class="pill" style="grid-column:2">normal</span><span class="pill">read-only</span><span class="pill">chat-only</span>
      <b>Tools</b>${cell("All")}${cell("Four", "read, grep, find, ls")}${cell("None", "", "blocked")}
      <b>Commands</b>${cell("All")}${cell("Read-only", "see below")}${cell("None", "", "blocked")}
    </div>
    <section class="part"><h2>A command in read-only</h2>
      <div class="card said missing"><span class="sticker">needs Permissions, macOS</span><p>With the sandbox on</p></div>${go("right")}
      <div class="card said runs"><p>Runs in the sandbox<small>It can write only to its own temporary folder</small></p></div>
      <div class="card said"><p>Without the sandbox</p></div>${go("right")}
      <div class="ends">${end("known to be read-only", "runs", "Runs")}${end("any other", "blocked", "Blocked")}</div>
    </section>
    <p class="foot">${ICON.shield}<span>A tool set only takes tools away. Any permission rules still apply.</span></p>`;
}

/** Each diagram: where its picture goes, and its HTML. */
export const DIAGRAMS = {
  "before-a-tool": { file: "public/images/before-a-tool.webp", draw: beforeATool },
  "asked-once": { file: "public/images/asked-once.webp", draw: askedOnce },
  "permissions-decides": { file: "extensions/permissions/images/how-it-decides.webp", draw: howPermissionsDecides },
  "toolsets-use": { file: "extensions/toolsets/images/what-pi-can-use.webp", draw: whatPiCanUse },
  "notifier-sends": { file: "extensions/notifier/images/how-an-event-is-sent.webp", draw: howAnEventIsSent },
  "sync-decides": { file: "extensions/sync/images/how-a-sync-decides.webp", draw: howASyncDecides },
  "sync-two-computers": { file: "extensions/sync/images/two-computers.webp", draw: twoComputers },
};

/** The page that shows a diagram, as `#shot`. */
export const diagramPage = (html) => `<!doctype html><meta charset="utf-8"><style>${CSS}</style><div id="shot">${html}</div>`;
