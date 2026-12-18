import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { parseColor, visibleWidth } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { getEditorTheme } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { createInteractiveTuiReference } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/tui-renderer.js";

import { words } from "../copy.ts";
import superFooter from "../index.ts";
import { WATCH_AGAIN } from "../git-watch.ts";
import { settingsText } from "./settings-text.mjs";
import { tick } from "../../../test/support/time.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";

// A home of the test's own with a repository where the harness works (`~/Development/pi-lot-pack`): the footer looks for
// `.git` on the disk, and the tests passed only where this checkout is at that place under the real home.

const HOME_BEFORE = process.env.HOME;
const OWN_HOME = temporarySync("super-footer-home-");
mkdirSync(join(OWN_HOME, "Development", "pi-lot-pack", ".git"), { recursive: true });
writeFileSync(join(OWN_HOME, "Development", "pi-lot-pack", ".git", "HEAD"), "ref: refs/heads/main\n");
mkdirSync(join(OWN_HOME, "Development", "pi-lot-pack", ".git", "refs"));
process.env.HOME = OWN_HOME;
process.once("exit", () => { process.env.HOME = HOME_BEFORE; rmSync(OWN_HOME, { recursive: true, force: true }); });

const TOLD_REPLACED = Symbol.for("super-footer.told-replaced");
try { initTheme(); } catch { /* already */ }
const EDITOR_TUI = { requestRender() {}, terminal: { rows: 24, columns: 80 } };
const EDITOR_KEYS = new KeybindingsManager();
/** The concrete colors a Pi theme gives for its tokens. */
const COLORS = Object.fromEntries(["text", "muted", "dim", "accent", "success", "warning", "error", "selectedBg"].map((token, index) => [token, parseColor(`#${(0x404040 + index * 0x101010).toString(16)}`)]));

/** Timers run by hand: `run()` fires what is due, so a test says when time passes. */
function clock() {
  let now = 0;
  const waiting = [];
  return {
    later: (work, ms) => { const timer = { at: now + ms, work }; waiting.push(timer); return timer; },
    cancel: (timer) => { const at = waiting.indexOf(timer); if (at >= 0) waiting.splice(at, 1); },
    pass(ms) {
      now += ms;
      for (;;) {
        const due = waiting.filter((timer) => timer.at <= now).sort((a, b) => a.at - b.at)[0];
        if (!due) return;
        waiting.splice(waiting.indexOf(due), 1);
        due.work();
      }
    },
    get pending() { return waiting.length; },
    get now() { return now; },
  };
}

/** Pi's event bus: one per Pi, shared by every extension. */
function bus() {
  const listeners = new Map();
  return {
    on: (channel, handler) => { listeners.set(channel, [...(listeners.get(channel) ?? []), handler]); return () => {}; },
    emit: (channel, data) => { for (const handler of listeners.get(channel) ?? []) handler(data); },
  };
}

/** A Pi with what Super Footer uses, and a record of what it did. */
function harness({ mode = "tui", packages = [], statuses = new Map(), context = () => ({ tokens: 76_400, contextWindow: 200_000, percent: 38.2 }), entries = [], agentDir = temporarySync("super-footer-test-"), events = bus(), time = clock(), git = () => ({ stdout: "# branch.ab +0 -0\n", code: 0, killed: false, truncated: false }), filters = () => ({ stdout: "", code: 1, killed: false, truncated: false }), cwd, colorMode = "truecolor", piSettings = {}, start = 0, projectTrusted = true, branch = "main" } = {}) {
  const handlers = new Map();
  /** The git folders the footer watches, each with its listener; a closed one is marked. */
  const watched = [];
  const watch = (path, options, listener) => {
    const one = { path, recursive: options.recursive, listener, closed: false, onError: undefined };
    watched.push(one);
    return { close() { one.closed = true; }, on(event, handler) { if (event === "error") one.onError = handler; } };
  };
  const commands = new Map();
  const notices = [];
  const record = { footer: undefined, renders: 0, branchListeners: 0, gitRuns: 0, branch, onBranch: undefined, watched };
  let fg = (tone, text) => `\x1b[1m${text}\x1b[22m`;
  let colors = COLORS;
  let appearance = "dark";
  const mode_ = colorMode;
  const pi = {
    on: (name, handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    events,
    registerCommand: (name, command) => commands.set(name, command),
    exec: async (command, args) => {
      assert.equal(command, "git");
      (record.allArgs ??= []).push(args);
      if (args.includes("config")) return filters();
      record.gitRuns += 1;
      record.lastStatusArgs = args;
      assert.ok(args.includes("--no-optional-locks"));
      return git();
    },
    getSettings: () => ({ packages, ...piSettings }),
    getThinkingLevel: () => "high",
  };
  const theme = { fg: (tone, text) => fg(tone, text), getColorMode: () => mode_, get colors() { return colors; }, get appearance() { return appearance; } };
  const ctx = {
    mode,
    hasUI: mode !== "print",
    cwd: cwd ?? join(process.env.HOME, "Development", "pi-lot-pack"),
    // Pi trusts a project without project settings unless the user said not to: no decision is saved for it.
    isProjectTrusted: () => projectTrusted,
    ui: {
      notify: (text, level) => notices.push([text, level]),
      getEditorComponent: () => record.editor,
      // As Pi does (`setCustomEditorComponent`): the slot is set, then the box is built from it at once (a
      // slot that only kept the factory could not show what Super Footer sees while a box is built).
      setEditorComponent: (factory) => { record.editor = factory; record.box = factory?.(EDITOR_TUI, getEditorTheme(), EDITOR_KEYS); },
      getEditorText: () => record.box?.getText?.() ?? "",
      setWidget: (key, factory, options) => {
        record.widget = factory ? { key, placement: options?.placement, view: factory({ requestRender: () => { record.renders += 1; } }, theme) } : undefined;
      },
      // As Pi's setExtensionFooter: the footer shown is disposed first, then the new one is set, or none.
      setFooter: (factory) => {
        record.footer?.dispose?.();
        record.footer = undefined;
        if (!factory) return;
        const tui = { requestRender: () => { record.renders += 1; } };
        const data = {
          getGitBranch: () => record.branch,
          getExtensionStatuses: () => statuses,
          onBranchChange: (listener) => { record.branchListeners += 1; record.onBranch = listener; return () => { record.branchListeners -= 1; }; },
        };
        record.footer = factory(tui, theme, data);
      },
    },
    sessionManager: {
      getCwd: () => join(process.env.HOME, "Development", "pi-lot-pack"),
      getSessionId: () => "s1",
      getLeafId: () => `leaf-${entries.length}`,
      getEntries: () => entries,
      getSessionName: () => "footer design",
      getHeader: () => ({ type: "session", id: "s1", timestamp: "2026-11-08T10:00:00.000Z", cwd: "/" }),
    },
    model: { id: "claude-opus-5-5", provider: "anthropic", reasoning: true, contextWindow: 200_000 },
    getContextUsage: context,
    modelRegistry: { isUsingOAuth: () => false },
  };
  superFooter(pi, { agentDir: () => agentDir, nerdFound: () => false, later: time.later, cancel: time.cancel, now: () => start + time.now, watch });
  const emit = (name, event = {}) => { for (const handler of handlers.get(name) ?? []) handler(event, ctx); };
  return {
    agentDir, ctx, emit, notices, record, events, time, commands, theme,
    setTheme: (next, look = appearance) => { fg = next; appearance = look; },
    /** A decision saved with Pi's /trust, in Pi's own file, under the folder's real path as Pi saves it. */
    trust: (folder, decision = true) => {
      folder = realpathSync(folder);
      const file = join(agentDir, "trust.json");
      const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
      writeFileSync(file, JSON.stringify({ ...saved, [folder]: decision }));
    },
    writeSettings: (text) => { mkdirSync(join(agentDir, "pi-lot-pack"), { recursive: true }); writeFileSync(join(agentDir, "pi-lot-pack", "super-footer.json"), text); },
    done: () => rmSync(agentDir, { recursive: true, force: true }),
  };
}

test("outside the terminal view it sets no footer and says nothing", () => {
  const pi = harness({ mode: "rpc" });
  pi.emit("session_start", { reason: "startup" });
  pi.writeSettings("{ broken");
  pi.emit("agent_settled");
  assert.equal(pi.record.footer, undefined);
  assert.deepEqual(pi.notices, []);
  pi.done();
});

test("two rows at every width, none wider than the width, with wide characters and long notices", () => {
  const statuses = new Map([["permissions", "permissions: sandbox paused until your next message"], ["toolsets", "工具集：只读 🌿"]]);
  const pi = harness({ statuses });
  pi.emit("session_start", { reason: "startup" });
  for (let width = 0; width <= 160; width += 1) {
    const lines = pi.record.footer.render(width);
    assert.equal(lines.length, 3, `width ${width}`);
    assert.equal(lines[1], "", "a blank line between the two rows (rowGap)");
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `width ${width}: ${JSON.stringify(line)}`);
  }
  const wide = pi.record.footer.render(160).map(plain).join("\n");
  for (const shown of ["~/Development/pi-lot-pack", "main", "footer design", "claude-opus-5-5", "thinking high", "context 38%", "permissions: sandbox paused"]) assert.match(wide, new RegExp(shown.replace(/[$]/g, "\\$")));
  assert.match(pi.record.footer.render(40).filter(Boolean)[1], /permissions/, "a narrow footer still shows the permission notice");
  pi.done();
});

test("tokens and cost count every usage of the session file, as Pi's own footer does", () => {
  const usage = (cost) => ({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: cost } });
  const entries = [
    { type: "message", message: { role: "assistant", usage: usage(1) } },
    { type: "message", message: { role: "toolResult", usage: usage(0.25) } },
    { type: "message", message: { role: "user" } },
    { type: "usage", usage: usage(0.5) },
    { type: "compaction", usage: usage(0.05) },
    { type: "branch_summary", usage: usage(0.04) },
    { type: "branch_summary" },
  ];
  const pi = harness({ entries });
  pi.emit("session_start", { reason: "startup" });
  assert.match(pi.record.footer.render(120).filter(Boolean)[1], /\$1\.84/);
  pi.done();
});

test("a failure while drawing shows one plain line instead of stopping Pi", () => {
  const pi = harness({ context: () => { throw new Error("stale"); } });
  pi.emit("session_start", { reason: "startup" });
  const lines = pi.record.footer.render(60);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /~\/Development\/pi-lot-pack {2}claude-opus-5-5/);
  assert.deepEqual(pi.record.footer.render(5).map(visibleWidth), [5]);
  pi.done();
});

test("a bad settings file is told once and the last good settings stay; a fixed file redraws", () => {
  const pi = harness();
  pi.writeSettings(settingsText({ hide: ["git.branch"] }));
  pi.emit("session_start", { reason: "startup" });
  assert.doesNotMatch(pi.record.footer.render(120)[0], /main/);

  pi.writeSettings("{ broken");
  pi.emit("agent_settled");
  pi.emit("input", { text: "hi" });
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  assert.deepEqual(pi.notices, [[words.notices.badSettings(file, words.settings.notJson, true), "warning"]]);
  assert.doesNotMatch(pi.record.footer.render(120)[0], /main/, "still the last good settings");

  const before = pi.record.renders;
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch"], right: [] }] }));
  pi.emit("agent_settled");
  assert.ok(pi.record.renders > before, "the footer is drawn again");
  assert.deepEqual(pi.record.footer.render(120).map((line) => line.replace(/\x1b\[[0-9;]*m/g, "")), ["main"]);
  pi.done();
});

test("the sync extension is told at load and on its hello that the footer reads its settings file again itself", () => {
  const events = bus();
  const told = [];
  events.on("sync:handles", (data) => told.push(data));
  const pi = harness({ events });
  const handles = { v: 1, source: "super-footer", paths: ["pi-lot-pack/super-footer.json"] };
  assert.deepEqual(told, [handles], "once at load, before any session");
  events.emit("sync:hello", { v: 1 });
  assert.deepEqual(told, [handles, handles]);
  pi.done();
});

test("a sync that changed the settings file draws the new settings at once; one that changed other files reads nothing", () => {
  const pi = harness();
  pi.writeSettings(settingsText({ hide: ["git.branch"] }));
  pi.emit("session_start", { reason: "startup" });
  assert.doesNotMatch(pi.record.footer.render(120)[0], /main/);

  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch"], right: [] }] }));
  for (const other of [{ v: 1, paths: ["settings.json", "pi-lot-pack/notifier.json"] }, { v: 2, paths: ["pi-lot-pack/super-footer.json"] }, { v: 1, paths: "pi-lot-pack/super-footer.json" }, null]) {
    const before = pi.record.renders;
    pi.events.emit("sync:changed", other);
    assert.equal(pi.record.renders, before, JSON.stringify(other));
    assert.doesNotMatch(pi.record.footer.render(120)[0], /main/, `not read again: ${JSON.stringify(other)}`);
  }

  const before = pi.record.renders;
  pi.events.emit("sync:changed", { v: 1, paths: ["settings.json", "pi-lot-pack/super-footer.json"] });
  assert.ok(pi.record.renders > before, "the footer is drawn again");
  assert.deepEqual(pi.record.footer.render(120).map((line) => line.replace(/\x1b\[[0-9;]*m/g, "")), ["main"]);

  // A bad file is told as a message's read tells it, and the last good settings stay.
  pi.writeSettings("{ broken");
  pi.events.emit("sync:changed", { v: 1, paths: ["pi-lot-pack/super-footer.json"] });
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  assert.deepEqual(pi.notices, [[words.notices.badSettings(file, words.settings.notJson, true), "warning"]]);
  assert.deepEqual(pi.record.footer.render(120).map((line) => line.replace(/\x1b\[[0-9;]*m/g, "")), ["main"]);
  pi.done();
});

test("a sync's change after the session ended, or outside the terminal view, is read when the next session starts", () => {
  const pi = harness();
  pi.emit("session_start", { reason: "startup" });
  pi.emit("session_shutdown", { reason: "quit" });
  pi.writeSettings("{ broken");
  pi.events.emit("sync:changed", { v: 1, paths: ["pi-lot-pack/super-footer.json"] });
  assert.deepEqual(pi.notices, [], "nothing said to a session that ended");
  pi.emit("session_start", { reason: "startup" });
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  assert.deepEqual(pi.notices, [[words.notices.badSettings(file, words.settings.notJson, true), "warning"]], "said by the next session");
  pi.done();
  const rpc = harness({ mode: "rpc" });
  rpc.emit("session_start", { reason: "startup" });
  rpc.writeSettings("{ broken");
  rpc.events.emit("sync:changed", { v: 1, paths: ["pi-lot-pack/super-footer.json"] });
  assert.deepEqual(rpc.notices, []);
  rpc.done();
});

test("another extension that sets its own footer is told once per Pi process, without a name; /reload and a session switch are not", async () => {
  const other = () => ({ render: () => ["another footer"] });
  delete globalThis[TOLD_REPLACED];
  // Another extension sets its footer after Super Footer: Pi disposes Super Footer's. Told at the next event.
  const first = harness();
  first.emit("session_start", { reason: "startup" });
  first.ctx.ui.setFooter(other);
  assert.deepEqual(first.notices, []);
  first.emit("input", { text: "hello" });
  assert.deepEqual(first.notices, [[words.notices.replaced, "warning"]]);
  await first.commands.get("super-footer").handler("check", first.ctx);
  assert.ok(first.notices.at(-1)[0].includes(words.check.replaced), first.notices.at(-1)[0]);
  // The next session sets Super Footer's footer again, and nothing took its place there yet.
  first.emit("session_shutdown", { reason: "new" });
  first.ctx.ui.setFooter(undefined);
  first.emit("session_start", { reason: "new" });
  await first.commands.get("super-footer").handler("check", first.ctx);
  assert.ok(!first.notices.at(-1)[0].includes(words.check.replaced), first.notices.at(-1)[0]);
  // Once per Pi process.
  const again = harness();
  again.emit("session_start", { reason: "startup" });
  again.ctx.ui.setFooter(other);
  again.emit("input", { text: "hello" });
  assert.deepEqual(again.notices, []);
  delete globalThis[TOLD_REPLACED];
  // Another extension hands the footer back to Pi's own: Super Footer's is taken away as well.
  const handedBack = harness();
  handedBack.emit("session_start", { reason: "startup" });
  handedBack.ctx.ui.setFooter(undefined);
  handedBack.emit("agent_start");
  assert.deepEqual(handedBack.notices, [[words.notices.replaced, "warning"]]);
  delete globalThis[TOLD_REPLACED];
  // /reload, as Pi 1.7 does it: the footer is taken away first, the session ends after. (Pi then drops this instance;
  // an event after it here shows that the session's end forgot what was taken.)
  const reloaded = harness();
  reloaded.emit("session_start", { reason: "startup" });
  reloaded.ctx.ui.setFooter(undefined);
  reloaded.emit("session_shutdown", { reason: "reload" });
  reloaded.emit("input", { text: "hello" });
  assert.deepEqual(reloaded.notices, []);
  // A session switch: the session ends first, then the footer is taken away, then the next session sets it again.
  const switched = harness();
  switched.emit("session_start", { reason: "startup" });
  switched.emit("session_shutdown", { reason: "new" });
  switched.ctx.ui.setFooter(undefined);
  switched.emit("session_start", { reason: "new" });
  switched.emit("input", { text: "hello" });
  assert.deepEqual(switched.notices, []);
  await switched.commands.get("super-footer").handler("check", switched.ctx);
  assert.ok(!switched.notices.at(-1)[0].includes(words.check.replaced), switched.notices.at(-1)[0]);
  delete globalThis[TOLD_REPLACED];
  for (const one of [first, again, handedBack, reloaded, switched]) one.done();
});

test("a new theme is drawn, and taking the footer away stops its listener", () => {
  const pi = harness();
  pi.emit("session_start", { reason: "startup" });
  const before = pi.record.footer.render(80)[0];
  // A light theme in place of a dark one: the palette's light variant.
  pi.setTheme((tone, text) => `\x1b[3m${text}\x1b[23m`, "light");
  assert.equal(pi.record.footer.render(80)[0], before, "the same frame, kept");
  pi.record.footer.invalidate();
  assert.notEqual(pi.record.footer.render(80)[0], before);
  assert.equal(pi.record.branchListeners, 1);
  pi.record.footer.dispose();
  assert.equal(pi.record.branchListeners, 0);
  pi.done();
});

const plain = (line) => line.replace(/\x1b\[[0-9;]*m/g, "");

test("a session switch or /reload keeps the last good settings of a broken file, and says nothing again", () => {
  const first = harness();
  first.writeSettings(settingsText({ rows: [{ left: ["model"], right: [] }] }));
  first.emit("session_start", { reason: "startup" });
  first.writeSettings("{ broken");
  first.emit("agent_settled");
  assert.equal(first.notices.length, 1);
  // Pi loads the extension anew for the next session: a new instance, the same process and file.
  const next = harness({ agentDir: first.agentDir });
  next.emit("session_start", { reason: "new" });
  assert.deepEqual(next.record.footer.render(80).map(plain), ["claude-opus-5-5"], "still one row, the last good one");
  next.emit("agent_settled");
  assert.deepEqual(next.notices, []);
  first.done();
});

test("a file that cannot be read is told once, however many turns go by", { skip: process.getuid?.() === 0 }, () => {
  const pi = harness();
  pi.writeSettings(settingsText({ hide: ["cost"] }));
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  pi.emit("session_start", { reason: "startup" });
  chmodSync(file, 0o000);
  for (let turn = 0; turn < 4; turn += 1) { pi.emit("input", { text: "hi" }); pi.emit("agent_settled"); }
  chmodSync(file, 0o600);
  assert.deepEqual(pi.notices, [[words.notices.badSettings(file, words.settings.unreadable, true), "warning"]]);
  pi.done();
});

test("the texts of other extensions reach the screen without their escapes and hidden characters, sorted by key", () => {
  const statuses = new Map([["zz", "z-last"], ["permissions", "\x1b[31mred\x1b[39m \u202eturned \x1b]8;;https://x\x07link\x1b]8;;\x07"]]);
  const pi = harness({ statuses });
  pi.emit("session_start", { reason: "startup" });
  const line = pi.record.footer.render(160).filter(Boolean)[1];
  assert.doesNotMatch(line, /\x1b\[31m|\u202e|\]8;;/);
  assert.match(plain(line), /red turned link {2}z-last/);
  pi.done();
});

/** Another extension as the protocol asks: it listens at load and answers each hello with what it has. */
function todoExtension(events, items) {
  events.on("super-footer:hello", () => { for (const item of items()) events.emit("super-footer:segment", { v: 1, ...item }); });
}

test("the hello at session start reaches an extension that listens from load, and its item is drawn", () => {
  const events = bus();
  todoExtension(events, () => [{ id: "todo.progress", text: "todo 3/7", tone: "muted" }]);
  const pi = harness({ events });
  pi.emit("session_start", { reason: "startup" });
  assert.match(plain(pi.record.footer.render(160).filter(Boolean)[1]), /todo 3\/7$/);
  assert.deepEqual(pi.notices, [], "at the first start the items are only noted");
  pi.done();
});

test("after /reload only the items this Pi process has not seen are told, once, in one notice", () => {
  const events = bus();
  let items = [{ id: "seen.before", text: "old" }];
  todoExtension(events, () => items);
  const time = clock();
  const first = harness({ events, time });
  first.emit("session_start", { reason: "startup" });
  first.emit("session_shutdown");
  items = [{ id: "seen.before", text: "old" }, { id: "brand.new", text: "new" }];
  const reloaded = harness({ events: bus(), time, agentDir: first.agentDir });
  // The reloaded Pi has a bus of its own; the other extension is loaded anew on it.
  todoExtension(reloaded.events, () => items);
  reloaded.emit("session_start", { reason: "reload" });
  time.pass(1500);
  assert.deepEqual(reloaded.notices, [[words.notices.newSegments(["brand.new"]), "info"]]);
  reloaded.emit("session_shutdown");
  assert.equal(time.pending, 0, "no timer left after shutdown");
  first.done();
});

test("a good change of the settings is said only in the turn that used the skill", () => {
  const pi = harness();
  pi.emit("session_start", { reason: "startup" });
  pi.writeSettings(settingsText({ hide: ["cost"] }));
  pi.emit("agent_settled");
  assert.deepEqual(pi.notices, [], "another window or the user's hand: quiet");
  pi.emit("input", { text: "/skill:super-footer hide the tokens" });
  pi.writeSettings(settingsText({ hide: ["tokens"] }));
  pi.emit("agent_settled");
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  assert.deepEqual(pi.notices, [[words.notices.settingsUsed(file), "info"]]);
  pi.emit("input", { text: "next" });
  pi.writeSettings(settingsText({ hide: [] }));
  pi.emit("agent_settled");
  assert.equal(pi.notices.length, 1, "the next turn is quiet again");
  pi.done();
});

test("git runs at start and after tools that change files, not after read, and not outside a repository", async () => {
  const time = clock();
  const pi = harness({ time, git: () => ({ stdout: "# branch.ab +1 -0\n1 .M N... 1 1 1 a b f.ts\n", code: 0, killed: false, truncated: false }) });
  pi.emit("session_start", { reason: "startup" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 1);
  assert.match(plain(pi.record.footer.render(160)[0]), /main {2}~1 ⇡1/);
  pi.emit("tool_execution_start", { toolName: "read" });
  pi.emit("tool_execution_end", { toolName: "read" });
  time.pass(5000);
  assert.equal(pi.record.gitRuns, 1);
  pi.emit("tool_execution_end", { toolName: "bash" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 2);
  pi.record.branch = null;
  pi.record.onBranch();
  time.pass(5000);
  assert.equal(pi.record.gitRuns, 2);
  assert.doesNotMatch(plain(pi.record.footer.render(160)[0]), /~1/, "outside a repository the state is gone");
  pi.emit("session_shutdown");
  assert.equal(time.pending, 0);
  pi.done();
});

test("what Pi is doing: the tools running, gone when Pi settles; under another extension's page the footer leaves room and says nothing of waiting", () => {
  const pi = harness();
  pi.emit("session_start", { reason: "startup" });
  pi.emit("agent_start");
  pi.emit("tool_execution_start", { toolName: "bash" });
  pi.emit("tool_execution_start", { toolName: "bash" });
  assert.match(plain(pi.record.footer.render(160)[0]), /running bash ×2/);
  pi.emit("ui_prompt_start", { kind: "custom" });
  assert.deepEqual(pi.record.footer.render(160), [], "room for the page");
  pi.emit("ui_prompt_end", { kind: "custom" });
  assert.match(plain(pi.record.footer.render(160)[0]), /running bash ×2/, "back when it closes");
  assert.doesNotMatch(plain(pi.record.footer.render(160).join("\n")), /waiting/);
  pi.emit("agent_settled");
  assert.doesNotMatch(plain(pi.record.footer.render(160)[0]), /running/);
  pi.done();
});

test("/super-footer check says what the footer reads and shows; another word is refused", async () => {
  const events = bus();
  todoExtension(events, () => [{ id: "todo.progress", text: "todo 3/7" }]);
  const pi = harness({ events, statuses: new Map([["permissions", "permissions: sandbox on"]]) });
  pi.writeSettings(settingsText({ color: "red" }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(30);
  const command = pi.commands.get("super-footer");
  await command.handler("check", pi.ctx);
  const [report] = pi.notices.at(-1);
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  for (const line of [words.check.settingsUsed(file), words.check.settingsUnknown(["color"]), words.check.segmentsAt(30), words.check.segment("todo.progress", "todo 3/7", words.check.why.noRoom), words.check.status("status.permissions", "permissions: sandbox on")]) {
    assert.ok(report.includes(line), `${line}\n---\n${report}`);
  }
  await command.handler("menu", pi.ctx);
  assert.deepEqual(pi.notices.at(-1), [words.command.unknownArgument("menu"), "warning"]);
  pi.done();
});

test("a session that ends before the reload notice is due leaves no timer and says nothing", () => {
  const time = clock();
  const pi = harness({ time });
  todoExtension(pi.events, () => [{ id: "late.arrival", text: "x" }]);
  pi.emit("session_start", { reason: "reload" });
  pi.emit("session_shutdown");
  assert.equal(time.pending, 0);
  time.pass(5000);
  assert.deepEqual(pi.notices, []);
  pi.done();
});

test("the repository's own filter programs are switched off for git status; when its config cannot be read, git status does not run", async () => {
  const time = clock();
  let config = { stdout: "local\tfilter.evil.clean ./x\nglobal\tfilter.lfs.clean git-lfs clean -- %f\n", code: 0, killed: false, truncated: false };
  const pi = harness({ time, filters: () => config });
  pi.emit("session_start", { reason: "startup" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 1);
  const args = pi.record.lastStatusArgs.join(" ");
  assert.match(args, /-c filter\.evil\.clean= -c filter\.evil\.process=/);
  assert.doesNotMatch(args, /filter\.lfs/, "the user's own git-lfs stays on");
  config = { stdout: "", code: 0, killed: true, truncated: false };
  pi.emit("tool_execution_end", { toolName: "bash" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 1, "no status without the list of filters");
  pi.emit("session_shutdown");
  pi.done();
});

test("in the turn that used the skill, the end of the turn says how the settings are, each time, also a change read mid-turn", () => {
  const pi = harness();
  pi.emit("session_start", { reason: "startup" });
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  const bad = [words.notices.badSettings(file, words.settings.notJson, true), "warning"];
  for (let turn = 0; turn < 2; turn += 1) {
    pi.emit("input", { text: "/skill:super-footer change it" });
    pi.writeSettings(`{ broken ${turn}`);
    pi.emit("agent_settled");
  }
  assert.deepEqual(pi.notices, [bad, bad], "the same mistake twice is said twice");
  pi.emit("input", { text: "/skill:super-footer fix it" });
  pi.writeSettings(settingsText({ hide: ["cost"] }));
  pi.emit("input", { text: "and go on", source: "interactive", streamingBehavior: "steer" });
  pi.emit("agent_settled");
  assert.deepEqual(pi.notices.at(-1), [words.notices.settingsUsed(file), "info"], "read when the user spoke mid-turn, still said at the end");
  pi.done();
});

test("an item may not take a built-in module's id", () => {
  const events = bus();
  todoExtension(events, () => [{ id: "git.branch", text: "release/1.0" }, { id: "git.status", text: "clean" }]);
  const pi = harness({ events });
  pi.emit("session_start", { reason: "startup" });
  const top = plain(pi.record.footer.render(160)[0]);
  assert.match(top, /main/);
  assert.doesNotMatch(top, /release\/1\.0|clean/);
  pi.done();
});

test("the check says why an item is not shown: hidden by the settings, no place in the rows, or no room", async () => {
  const events = bus();
  todoExtension(events, () => [{ id: "a.one", text: "A one" }, { id: "b.two", text: "B two" }]);
  const pi = harness({ events });
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: [] }], hide: ["b.two"] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(80);
  await pi.commands.get("super-footer").handler("check", pi.ctx);
  const [report] = pi.notices.at(-1);
  assert.ok(report.includes(words.check.segment("a.one", "A one", words.check.why.noPlace)), report);
  assert.ok(report.includes(words.check.segment("b.two", "B two", words.check.why.hidden)), report);
  pi.done();
});

test("tokens, cache reads and writes and the latest cache hit are counted as Pi's own footer counts them", () => {
  const usage = (input, output, cacheRead, cacheWrite) => ({ input, output, cacheRead, cacheWrite, cost: { total: 0 } });
  const entries = [
    { type: "message", message: { role: "assistant", usage: usage(1000, 200, 3000, 500) } },
    { type: "message", message: { role: "toolResult", usage: usage(100, 50, 0, 0) } },
    { type: "usage", usage: usage(0, 0, 4000, 0) },
    // Pi's footer: the hit is the latest assistant's cacheRead over input + cacheRead + cacheWrite, here 6000 / 8000.
    { type: "message", message: { role: "assistant", usage: usage(1500, 250, 6000, 500) } },
  ];
  const pi = harness({ entries });
  pi.emit("session_start", { reason: "startup" });
  const row = plain(pi.record.footer.render(200).filter(Boolean)[1]);
  assert.match(row, /↑2\.6k ↓500/);
  assert.match(row, /R13k W1\.0k hit 75%/);
  pi.done();
});

/** What `/super-footer check` says now. */
const checked = async (pi) => { await pi.commands.get("super-footer").handler("check", pi.ctx); return pi.notices.at(-1)[0]; };
const TRUSTED_HERE = words.check.trusted("~/Development/pi-lot-pack", ["pr", "runtime"]);

// The user's own `!git push` left the footer at ⇡1 until the next turn: Pi tells an extension only of its own tools.
test("a change in the repository's git folders, made outside Pi's tools, reads git status again; watched only while it is wanted", async () => {
  const time = clock();
  let ahead = 1;
  const pi = harness({ time, git: () => ({ stdout: `# branch.ab +${ahead} -0\n`, code: 0, killed: false, truncated: false }) });
  pi.emit("session_start", { reason: "startup" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 1);
  assert.match(plain(pi.record.footer.render(160)[0]), /main {2}⇡1/);
  const dotGit = realpathSync(join(process.env.HOME, "Development", "pi-lot-pack", ".git"));
  const open = () => pi.record.watched.filter((one) => !one.closed).map(({ path, recursive }) => [path, recursive]);
  assert.deepEqual(open(), [[dotGit, false], [join(dotGit, "refs"), true]], "no reftable folder here");
  // The push, in a command of the user's own: no event of Pi's.
  ahead = 0;
  pi.record.watched.find((one) => one.recursive).listener("rename", "remotes/origin/main");
  time.pass(100);
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 2);
  assert.doesNotMatch(plain(pi.record.footer.render(160)[0]), /⇡/);
  assert.equal(pi.record.watched.length, 2, "the same folders are not watched again");
  // Without git.status and git.lines in a row, nothing is watched; back in a row, watched again.
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"] }] }));
  pi.emit("agent_settled");
  assert.deepEqual(open(), []);
  pi.writeSettings(settingsText({ rows: [{ left: ["git.status"], right: [] }] }));
  pi.emit("agent_settled");
  assert.equal(open().length, 2);
  // A watch that fails (too many open files, a folder replaced) is set up again after a while, not at once.
  pi.record.watched.at(-1).onError();
  assert.equal(open().length, 1);
  time.pass(WATCH_AGAIN - 1);
  assert.equal(open().length, 1);
  time.pass(1);
  assert.equal(open().length, 2);
  // Outside a repository, nothing either; and the session's end leaves no watch and no timer.
  pi.record.branch = null;
  pi.record.onBranch();
  assert.deepEqual(open(), []);
  pi.record.branch = "main";
  pi.record.onBranch();
  assert.equal(open().length, 2);
  // The footer taken away (another extension's, /reload) stops the watch; so does the session's end.
  pi.ctx.ui.setFooter(undefined);
  assert.deepEqual(open(), []);
  pi.emit("session_start", { reason: "reload" });
  assert.equal(open().length, 2);
  pi.emit("session_shutdown");
  assert.deepEqual(open(), []);
  time.pass(5000);
  assert.equal(time.pending, 0);
  pi.done();
});

test("git status runs in any repository, trusted or not: it runs only git, with its protection", async () => {
  const time = clock();
  const pi = harness({ time });
  pi.emit("session_start", { reason: "startup" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 1, "no Trust decision saved, and Pi trusts the project on its own");
  assert.ok((await checked(pi)).includes(words.check.notTrusted([])));
  pi.emit("session_shutdown");
  pi.done();
});

test("pr and runtime run only in a project with a saved Trust decision from Pi, read once a session; the check names the placed ones", async () => {
  const pi = harness();
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch", "pr", "runtime"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  // Pi trusts a project without project settings on its own: that is no decision, so it does not count.
  assert.ok((await checked(pi)).includes(words.check.notTrusted(["pr", "runtime"])));
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch", "pr", "runtime"], right: ["*"] }], hide: ["pr"] }));
  assert.ok((await checked(pi)).includes(words.check.notTrusted(["runtime"])), "a hidden one is not named");
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch", "pr", "runtime"], right: ["*"] }] }));
  pi.trust(join(process.env.HOME, "Development", "pi-lot-pack"));
  // Read once a session, as Pi uses a new decision only after a restart.
  assert.ok((await checked(pi)).includes(words.check.notTrusted(["pr", "runtime"])));
  pi.emit("session_start", { reason: "startup" });
  assert.ok((await checked(pi)).includes(TRUSTED_HERE));
  pi.emit("session_shutdown");
  pi.done();
});

test("git status runs only while git.status or git.lines is in a row: nothing drawn, nothing run", async () => {
  const time = clock();
  const pi = harness({ time });
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("tool_execution_end", { toolName: "bash" });
  time.pass(5000);
  await tick();
  assert.equal(pi.record.gitRuns, 0);
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch", "git.lines"], right: ["*"] }] }));
  pi.emit("input", { text: "hi" });
  time.pass(300);
  await tick();
  assert.ok(pi.record.allArgs.some((args) => args.includes("status")), "placed: it starts when the settings are read");
  pi.emit("session_shutdown");
  pi.done();
});

test("outside a repository the check says only runtime runs: pr needs a repository", async () => {
  const folder = temporarySync("super-footer-plain-");
  const pi = harness({ cwd: folder, branch: null });
  pi.trust(folder);
  pi.emit("session_start", { reason: "startup" });
  assert.ok((await checked(pi)).includes(words.check.trusted(realpathSync(folder).replace(process.env.HOME, "~"), ["runtime"])));
  pi.emit("session_shutdown");
  pi.done();
  rmSync(folder, { recursive: true, force: true });
});

test("a trust file that cannot be read now is read again later, not kept as untrusted for the session", async () => {
  const pi = harness();
  writeFileSync(join(pi.agentDir, "trust.json"), "{ broken");
  pi.emit("session_start", { reason: "startup" });
  assert.ok((await checked(pi)).includes(words.check.notTrusted([])));
  writeFileSync(join(pi.agentDir, "trust.json"), JSON.stringify({ [realpathSync(join(process.env.HOME, "Development"))]: true }));
  assert.ok((await checked(pi)).includes(words.check.trusted("~/Development", ["pr", "runtime"])));
  pi.emit("session_shutdown");
  pi.done();
});

test("a nearer Do not trust, a session Pi does not trust, or a trust file that cannot be read trusts nothing", async () => {
  for (const [why, setUp, projectTrusted] of [
    ["a nearer Do not trust", (pi) => { pi.trust(join(process.env.HOME, "Development")); pi.trust(join(process.env.HOME, "Development", "pi-lot-pack"), false); }, true],
    ["Pi does not trust this session", (pi) => pi.trust(join(process.env.HOME, "Development")), false],
    ["a trust file that cannot be read", (pi) => writeFileSync(join(pi.agentDir, "trust.json"), "{ broken"), true],
  ]) {
    const pi = harness({ projectTrusted });
    setUp(pi);
    pi.emit("session_start", { reason: "startup" });
    assert.ok((await checked(pi)).includes(words.check.notTrusted([])), why);
    pi.emit("session_shutdown");
    pi.done();
  }
});

test("a filter name that -c cannot spell keeps git status from running", async () => {
  const time = clock();
  const pi = harness({ time, filters: () => ({ stdout: "local\tfilter.a=b.clean ./x\n", code: 0, killed: false, truncated: false }) });
  pi.emit("session_start", { reason: "startup" });
  time.pass(300);
  await tick();
  assert.equal(pi.record.gitRuns, 0);
  pi.emit("session_shutdown");
  pi.done();
});

test("a skill message whose turn never ran leaves no mark: the next turn tells a bad file as usual", () => {
  const pi = harness();
  pi.emit("session_start", { reason: "startup" });
  pi.emit("input", { text: "/skill:super-footer change it" });
  // No agent_settled: the prompt failed before it ran (no model, no key).
  pi.emit("input", { text: "hello" });
  // Another window saves good settings: quiet, as in any turn without the skill.
  pi.writeSettings(settingsText({ hide: ["cost"] }));
  pi.emit("agent_settled");
  assert.deepEqual(pi.notices, []);
  pi.emit("input", { text: "next" });
  pi.writeSettings("{ broken");
  pi.emit("agent_settled");
  const file = join(pi.agentDir, "pi-lot-pack", "super-footer.json");
  assert.deepEqual(pi.notices, [[words.notices.badSettings(file, words.settings.notJson, true), "warning"]]);
  pi.done();
});

test("a trusted repository whose git folder is outside every trusted folder is not trusted: gh reads that folder's config", async () => {
  const outside = temporarySync("super-footer-gitdir-");
  const project = temporarySync("super-footer-project-");
  execFileSync("git", ["init", "-q", `--separate-git-dir=${join(outside, "repo.git")}`, project]);
  const pi = harness({ cwd: project });
  pi.trust(project);
  pi.writeSettings(settingsText({ rows: [{ left: ["git.branch", "pr", "runtime"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  // The check names the folder to trust: /trust in the project alone cannot help. runtime runs: the folder is trusted.
  assert.ok((await checked(pi)).includes(words.check.gitFolderNotTrusted(join(realpathSync(outside), "repo.git").replace(process.env.HOME, "~"), ["pr"])), "the .git file points outside the trusted folder");
  pi.trust(outside);
  pi.emit("session_start", { reason: "startup" });
  assert.ok((await checked(pi)).includes(words.check.trusted(realpathSync(project).replace(process.env.HOME, "~"), ["pr", "runtime"])));
  pi.emit("session_shutdown");
  pi.done();
  rmSync(outside, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

test("a trusted folder inside an untrusted repository is not trusted: the repository's own folder must be", async () => {
  const outer = temporarySync("super-footer-trust-");
  execFileSync("git", ["init", "-q"], { cwd: outer });
  mkdirSync(join(outer, "inner"));
  const pi = harness({ cwd: join(outer, "inner") });
  pi.trust(join(outer, "inner"));
  pi.emit("session_start", { reason: "startup" });
  assert.ok((await checked(pi)).includes(words.check.notTrusted([])), "gh would read the outer repository's config");
  pi.trust(outer);
  pi.emit("session_start", { reason: "startup" });
  assert.ok(!(await checked(pi)).includes(words.check.notTrusted([])));
  pi.emit("session_shutdown");
  pi.done();
  rmSync(outer, { recursive: true, force: true });
});

test("NO_COLOR draws text only; a color set of the footer's own draws its colors; 256 colors draw no true color", () => {
  // A solid block is the scheme's own color (a block join's own, on a dark terminal, is a deep tint of it).
  const settings = settingsText({ palette: "tokyo-night", join: "arrow", fill: "solid", effects: "full" });
  const before = process.env.NO_COLOR;
  try {
    process.env.NO_COLOR = "1";
    const bare = harness();
    bare.writeSettings(settings);
    bare.emit("session_start", { reason: "startup" });
    assert.doesNotMatch(bare.record.footer.render(120).join(""), /\x1b/);
    bare.done();
  } finally {
    if (before === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = before;
  }
  const tokyo = harness();
  tokyo.writeSettings(settings);
  tokyo.emit("session_start", { reason: "startup" });
  // tokyo-night's accent, #7aa2f7, is the branch.
  assert.match(tokyo.record.footer.render(120)[0], /48;2;122;162;247m(?:\x1b\[[0-9;]*m)*main/);
  tokyo.done();
  const old = harness({ colorMode: "256color" });
  old.writeSettings(settings);
  old.emit("session_start", { reason: "startup" });
  assert.doesNotMatch(old.record.footer.render(120).join(""), /38;2;/);
  old.done();
});

test("the frame clock runs only while a moving effect is on screen, effects are full and Pi works; it stops after", () => {
  const time = clock();
  const pi = harness({ branch: null, time });
  pi.writeSettings(settingsText({ effects: "full" }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("agent_start");
  pi.emit("tool_execution_start", { toolName: "bash" });
  pi.record.footer.render(120);
  assert.equal(time.pending, 1, "the shimmer of the running tool moves");
  const before = pi.record.renders;
  for (let frame = 0; frame < 5; frame += 1) time.pass(80);
  assert.ok(pi.record.renders >= before + 4, "a frame every 80 ms");
  pi.emit("agent_settled");
  assert.equal(time.pending, 0, "Pi settled: the clock stops");
  pi.emit("agent_start");
  pi.writeSettings(settingsText({ effects: "calm" }));
  pi.emit("input", { text: "x", streamingBehavior: "steer" });
  pi.emit("tool_execution_start", { toolName: "bash" });
  pi.record.footer.render(120);
  assert.equal(time.pending, 0, "calm: nothing moves");
  pi.emit("session_shutdown");
  pi.done();
});

test("a module's own moving effect runs the frame clock with every switch off, only while Pi works", () => {
  const time = clock();
  const pi = harness({ branch: null, time });
  pi.writeSettings(settingsText({ effects: "off", styles: { cwd: { effect: "shimmer" } } }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  assert.equal(time.pending, 0, "Pi idle: nothing moves");
  pi.emit("agent_start");
  pi.record.footer.render(120);
  assert.equal(time.pending, 1, "the chosen shimmer moves");
  pi.emit("agent_settled");
  assert.equal(time.pending, 0);
  pi.writeSettings(settingsText({ effects: "off", styles: { cwd: { effect: "rainbow" } } }));
  pi.emit("agent_start");
  pi.emit("input", { text: "x", streamingBehavior: "steer" });
  pi.record.footer.render(120);
  assert.equal(time.pending, 0, "a rainbow stands still: no clock");
  pi.emit("session_shutdown");
  pi.done();
});

test("with 256 colors nothing moves: no frame clock, however full the effects", () => {
  const time = clock();
  const pi = harness({ branch: null, time, colorMode: "256color" });
  pi.writeSettings(settingsText({ effects: "full" }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("agent_start");
  pi.emit("tool_execution_start", { toolName: "bash" });
  pi.record.footer.render(120);
  pi.record.footer.render(120);
  assert.equal(time.pending, 0);
  pi.emit("session_shutdown");
  pi.done();
});

test("taking the footer away stops the frame clock", () => {
  const time = clock();
  const pi = harness({ branch: null, time });
  pi.writeSettings(settingsText({ effects: "full" }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("agent_start");
  pi.emit("tool_execution_start", { toolName: "bash" });
  pi.record.footer.render(120);
  assert.equal(time.pending, 1);
  pi.record.footer.dispose();
  assert.equal(time.pending, 0);
  pi.done();
});

test("the clock wakes only for a time module on screen: each minute, each second only while Pi works, never after", () => {
  const time = clock();
  const none = harness({ branch: null, time });
  none.emit("session_start", { reason: "startup" });
  none.record.footer.render(160);
  assert.equal(time.pending, 0, "no time module: no clock");
  none.done();

  const later = clock();
  const pi = harness({ branch: null, time: later, start: Date.parse("2026-11-08T14:32:10") });
  pi.writeSettings(settingsText({ rows: [{ left: ["time", "elapsed"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(160);
  assert.equal(later.pending, 1, "one wake for the next minute");
  assert.match(plain(pi.record.footer.render(160)[0]), /14:32/);
  const renders = pi.record.renders;
  later.pass(50_010);
  assert.ok(pi.record.renders > renders, "drawn again at the minute");
  pi.record.footer.render(160);
  assert.match(plain(pi.record.footer.render(160)[0]), /14:33/);
  pi.emit("agent_start");
  pi.record.footer.render(160);
  later.pass(1_005);
  pi.record.footer.render(160);
  later.pass(1_005);
  assert.match(plain(pi.record.footer.render(160)[0]), /this turn 0:02/);
  pi.emit("agent_settled");
  pi.record.footer.render(160);
  assert.match(plain(pi.record.footer.render(160)[0]), /this turn 0:02/, "the last turn's time stays");
  const settled = pi.record.renders;
  later.pass(3_000);
  assert.equal(pi.record.renders, settled, "no wake each second once Pi settles");
  pi.emit("session_shutdown");
  assert.equal(later.pending, 0, "nothing left after shutdown");
  pi.done();
});

test("the rows above the input box are drawn at once, before the footer: Pi draws them first", () => {
  const pi = harness();
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: [], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  assert.match(plain(pi.record.widget.view.render(120).join("\n")), /pi-lot-pack/);
  pi.emit("session_shutdown");
  pi.done();
});

test("what Pi does between tools: waits for the model, thinks, writes, compacts; each with its effect", () => {
  const time = clock();
  const pi = harness({ time });
  pi.writeSettings(settingsText({ effects: "full", rows: [{ left: ["activity"], right: ["thinking"] }] }));
  pi.emit("session_start", { reason: "startup" });
  const line = () => plain(pi.record.footer.render(120)[0]);
  // Two seconds of frames: a light passes and then waits as long as the text, so two frames alone may both fall in the wait.
  const moving = () => { const seen = new Set(); for (let step = 0; step < 25; step++) { seen.add(pi.record.footer.render(120)[0]); time.pass(80); } return seen.size > 1; };
  pi.emit("agent_start");
  pi.emit("before_provider_request", {});
  assert.match(line(), new RegExp(words.modules.activity.waiting));
  assert.ok(moving(), "the wait breathes");
  // The rainbow by itself: the colors of `thinking high`, the last thing on the line (it flows all
  // the while Pi works, beside the breath and the light).
  const rainbow = () => { const drawn = pi.record.footer.render(120)[0]; return drawn.slice(drawn.lastIndexOf("  ")); };
  const flowing = () => { const seen = new Set(); for (let step = 0; step < 5; step++) { seen.add(rainbow()); time.pass(80); } return seen.size > 1; };
  assert.ok(flowing(), "the rainbow flows while Pi waits for the model");
  pi.emit("message_start", { message: { role: "assistant" } });
  const streamed = (type) => pi.emit("message_update", { message: { role: "assistant" }, assistantMessageEvent: { type, delta: "x" } });
  streamed("thinking_delta");
  assert.match(line(), new RegExp(`${words.modules.activity.thinking}.*thinking high`));
  assert.ok(flowing(), "the rainbow flows while the model thinks");
  streamed("text_delta");
  assert.match(line(), new RegExp(words.modules.activity.writing));
  assert.ok(moving(), "a light passes while it writes");
  assert.ok(flowing(), "and the rainbow flows beside it");
  pi.emit("message_end", { message: { role: "assistant", usage: { output: 10 } } });
  assert.doesNotMatch(line(), new RegExp(`${words.modules.activity.writing}|${words.modules.activity.waiting}`));
  pi.emit("agent_settled");
  // A /compact with Pi otherwise idle: it breathes, and the frame clock runs for it.
  pi.emit("session_before_compact", {});
  assert.match(line(), new RegExp(words.modules.activity.compacting));
  assert.ok(time.pending > 0, "the frame clock runs while it compacts");
  assert.ok(moving(), "the compaction breathes");
  pi.emit("session_compact", {});
  assert.doesNotMatch(line(), new RegExp(words.modules.activity.compacting));
  pi.emit("session_shutdown");
  pi.done();
});

test("the line under the input box: put in, flowing while Pi works, Pi's own at rest; on another extension's input box too, and kept on top", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  try { initTheme(); } catch { /* already */ }
  const { getEditorTheme } = await import(join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"));
  const { KeybindingsManager } = await import(join(import.meta.dirname, "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js"));
  const time = clock();
  const pi = harness({ time });
  pi.writeSettings(settingsText({ effects: "full", rows: [{ left: ["cwd"], right: [] }] }));
  pi.emit("session_start", { reason: "startup" });
  assert.equal(typeof pi.record.editor, "function", "put in");
  pi.record.footer.render(80);
  const editor = pi.record.editor({ requestRender() {}, terminal: { rows: 24, columns: 80 } }, { ...getEditorTheme(), borderColor: (text) => `<pi>${text}</pi>` }, new KeybindingsManager());
  const bottom = () => editor.render(80).at(-1);
  assert.match(bottom(), /^<pi>─+<\/pi>$/, "at rest, Pi's own color");
  pi.emit("agent_start");
  // Pi draws the footer with the input box; the frame clock starts from the footer's frame.
  pi.record.footer.render(80);
  const first = bottom();
  assert.doesNotMatch(first, /<pi>/);
  assert.equal(new Set([...first.matchAll(/38;2;(\d+;\d+;\d+)m/g)].map((found) => found[1])).size > 10, true, "a gradient across it");
  time.pass(400);
  assert.notEqual(bottom(), first, "it flows");
  assert.ok(time.pending > 0, "the frame clock runs for it");
  pi.emit("agent_settled");
  assert.match(bottom(), /^<pi>─+<\/pi>$/);
  // Turned off: Super Footer takes its own out.
  pi.writeSettings(settingsText({ inputLine: false, rows: [{ left: ["cwd"], right: [] }] }));
  pi.emit("agent_settled");
  assert.equal(pi.record.editor, undefined, "taken out");
  pi.emit("session_shutdown");
  pi.done();
  // Another extension's input box: the line goes on it, its own drawing kept, and it goes back when the line is off.
  const { CustomEditor } = await import("@earendil-works/pi-coding-agent");
  class Prompt extends CustomEditor { render(width) { return super.render(width).map((line, at) => (at === 1 ? `❯ ${line}` : line)); } }
  const theirs = (tui, theme, keys) => new Prompt(tui, theme, keys);
  const built = (factory) => factory({ requestRender() {}, terminal: { rows: 24, columns: 80 } }, { ...getEditorTheme(), borderColor: (text) => `<pi>${text}</pi>` }, new KeybindingsManager());
  const otherTime = clock();
  const other = harness({ time: otherTime });
  other.ctx.ui.setEditorComponent(theirs);
  other.writeSettings(settingsText({ effects: "full", rows: [{ left: ["cwd"], right: [] }] }));
  other.emit("session_start", { reason: "startup" });
  assert.notEqual(other.record.editor, theirs, "the line is put on it");
  other.emit("agent_start");
  other.record.footer.render(80);
  const box = built(other.record.editor);
  assert.ok(box instanceof Prompt, "their box, built as they build it");
  assert.match(box.render(80)[1], /^❯ /, "their prompt kept");
  assert.doesNotMatch(box.render(80).at(-1), /<pi>/, "the line on it");
  // Put in again later by them: after a frame the line goes on top again.
  other.ctx.ui.setEditorComponent(theirs);
  other.record.footer.render(80);
  otherTime.pass(0);
  assert.notEqual(other.record.editor, theirs, "on top again");
  // A box that builds the one before it inside (as pi-command-history does) gets the line once, not twice.
  const wrapping = ((inner) => (tui, theme, keys) => inner(tui, theme, keys))(other.record.editor);
  other.ctx.ui.setEditorComponent(wrapping);
  other.record.footer.render(80);
  otherTime.pass(0);
  const twice = built(other.record.editor).render(80).at(-1);
  assert.equal(visibleWidth(twice), 80, "one line, drawn once");
  // Another extension that also wants to be on top: after a few trades, Super Footer waits.
  let trades = 0;
  for (let round = 0; round < 20; round += 1) {
    other.ctx.ui.setEditorComponent(theirs);
    other.record.footer.render(80);
    otherTime.pass(0);
    if (other.record.editor !== theirs) trades += 1;
  }
  assert.ok(trades <= 5, `${trades} trades`);
  // Off: their box goes back.
  otherTime.pass(3000);
  other.record.footer.render(80);
  otherTime.pass(0);
  other.writeSettings(settingsText({ inputLine: false, rows: [{ left: ["cwd"], right: [] }] }));
  other.emit("agent_settled");
  assert.equal(other.record.editor, theirs, "theirs again");
  other.emit("session_shutdown");
  other.done();
});

// The session switched while the line waited for a frame to go on another extension's
// box; what it waited for was left set, and the line never went on top again in the next session.
test("a session switch while the line waits leaves the next session able to put it on top again", async () => {
  const { CustomEditor } = await import("@earendil-works/pi-coding-agent");
  const theirs = (tui, theme, keys) => new CustomEditor(tui, theme, keys);
  const time = clock();
  const pi = harness({ time });
  pi.writeSettings(settingsText({ effects: "full", rows: [{ left: ["cwd"], right: [] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.ctx.ui.setEditorComponent(theirs);
  pi.record.footer.render(80);
  pi.emit("session_shutdown");
  pi.emit("session_start", { reason: "new" });
  assert.notEqual(pi.record.editor, theirs, "on at the start of the new session");
  pi.ctx.ui.setEditorComponent(theirs);
  pi.record.footer.render(80);
  time.pass(0);
  assert.notEqual(pi.record.editor, theirs, "on top again after another extension puts its box in");
  pi.emit("session_shutdown");
  pi.done();
});

test("after a stop the speed is no longer marked live: the guess from what came, as Pi's count is not the answer's", () => {
  const time = clock();
  const pi = harness({ time });
  pi.writeSettings(settingsText({ rows: [{ left: ["speed"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("message_start", { message: { role: "assistant" } });
  const delta = (text) => pi.emit("message_update", { message: { role: "assistant" }, assistantMessageEvent: { type: "text_delta", delta: text } });
  delta("x"); time.pass(1_000); delta("x".repeat(399));
  assert.match(plain(pi.record.footer.render(80)[0]), /~100 tok\/s/);
  time.pass(1_000);
  pi.emit("message_end", { message: { role: "assistant", stopReason: "aborted", usage: { output: 3 } } });
  pi.emit("agent_settled");
  // 400 characters, about 100 tokens, over 2 seconds from the first: 50 a second, not marked as live.
  assert.match(plain(pi.record.footer.render(80)[0]), /(?<!~)50 tok\/s/);
  pi.emit("session_shutdown");
  pi.done();
});

test("a moving effect in a row above the input box runs on the frame clock as one in the footer does", () => {
  const time = clock();
  const pi = harness({ time });
  pi.writeSettings(settingsText({ effects: "full", rows: [{ left: ["cwd"], right: ["activity"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("agent_start");
  pi.emit("tool_execution_start", { toolCallId: "t1", toolName: "bash" });
  pi.record.footer.render(120);
  const first = pi.record.widget.view.render(120)[0];
  assert.ok(time.pending > 0, "the frame clock runs");
  time.pass(400);
  assert.notEqual(pi.record.widget.view.render(120)[0], first, "the effect moved");
  pi.emit("session_shutdown");
  pi.done();
});

test("blank lines between rows, three rows too; under another extension's page both the footer and the rows above the input box leave the room", () => {
  const pi = harness();
  pi.writeSettings(settingsText({ rowGap: true, rows: [{ left: ["cwd"], right: [], above: true }, { left: ["context"], right: [] }, { left: ["model"], right: ["*"] }, ] }));
  pi.emit("session_start", { reason: "startup" });
  assert.deepEqual(pi.record.footer.render(120).map(plain).map((line) => line.trim() === ""), [false, true, false], "two rows below, a blank line between");
  pi.writeSettings(settingsText({ rowGap: true, rows: [{ left: ["cwd"], right: [] }, { left: ["context"], right: [] }, { left: ["model"], right: ["*"] }] }));
  pi.emit("agent_settled");
  assert.equal(pi.record.footer.render(120).length, 5, "three rows and two blank lines");
  pi.writeSettings(settingsText({ rowGap: true, rows: [{ left: ["cwd"], right: [], above: true }, { left: ["context"], right: [] }, { left: ["model"], right: ["*"] }] }));
  pi.emit("agent_settled");
  pi.emit("ui_prompt_start", { kind: "custom" });
  assert.deepEqual([pi.record.footer.render(120), pi.record.widget.view.render(120)], [[], []]);
  pi.emit("ui_prompt_end", { kind: "custom" });
  assert.equal(pi.record.widget.view.render(120).length, 1);
  assert.equal(pi.record.footer.render(120).length, 3);
  // A switch while a page was open leaves nothing covered.
  pi.emit("ui_prompt_start", { kind: "custom" });
  pi.emit("session_start", { reason: "new" });
  assert.equal(pi.record.footer.render(120).length, 3);
  pi.emit("session_shutdown");
  pi.done();
});

test("speed is the output of Pi's last answer over its time; context.left follows Pi's compaction settings", () => {
  const time = clock();
  const pi = harness({ time, piSettings: { compaction: { reserveTokens: 20_000, modelOverrides: { "anthropic/claude-opus-5-5": { reserveTokens: 30_000 } } } } });
  pi.writeSettings(settingsText({ rows: [{ left: ["speed", "context.left"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.emit("message_start", { message: { role: "assistant" } });
  // The wait before the first character does not count.
  time.pass(5_000);
  const delta = (text) => pi.emit("message_update", { message: { role: "assistant" }, assistantMessageEvent: { type: "text_delta", delta: text } });
  delta("x".repeat(40));
  assert.doesNotMatch(plain(pi.record.footer.render(160)[0]), /tok\/s/, "nothing before half a second of writing");
  time.pass(1_000);
  delta("x".repeat(200));
  // 240 characters in 1 second, about 4 to a token: about 60 a second, marked as a guess while Pi writes.
  assert.match(plain(pi.record.footer.render(160)[0]), /~60 tok\/s/);
  time.pass(100);
  delta("x".repeat(400));
  assert.match(plain(pi.record.footer.render(160)[0]), /~60 tok\/s/, "not updated again within 250 ms");
  time.pass(900);
  pi.emit("message_end", { message: { role: "assistant", usage: { output: 124 } } });
  const line = plain(pi.record.footer.render(160)[0]);
  // Pi's own count at the end: 124 tokens over 2 seconds from the first character.
  assert.match(line, /(?<!~)62 tok\/s/);
  // 200k window, 30k kept free for this model, 76.4k used.
  assert.match(line, /94k to compaction/);
  pi.done();
  const off = harness({ piSettings: { compaction: { enabled: false } } });
  off.writeSettings(settingsText({ rows: [{ left: ["context.left"], right: ["*"] }] }));
  off.emit("session_start", { reason: "startup" });
  assert.doesNotMatch(plain(off.record.footer.render(160)[0]), /compaction/);
  off.done();
});

test("another extension cannot send an item as one of the user's custom modules", () => {
  const events = bus();
  const pi = harness({ events });
  pi.writeSettings(settingsText({ custom: { note: { text: "mine" } }, rows: [{ left: ["custom.note"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  events.emit("super-footer:segment", { v: 1, id: "custom.note", text: "forged" });
  const line = plain(pi.record.footer.render(160)[0]);
  assert.match(line, /mine/);
  assert.doesNotMatch(line, /forged/);
  pi.done();
});

test("git.lines runs only when a row shows it, after status, with the repository's filters switched off", async () => {
  const runs = [];
  const time = clock();
  const pi = harness({
    time,
    filters: () => ({ stdout: "local\tfilter.evil.clean /x/evil.sh\n", code: 0, killed: false, truncated: false }),
    git: () => ({ stdout: "# branch.ab +0 -0\n3\t1\ta.txt\n", code: 0, killed: false, truncated: false }),
  });
  const exec = pi.record;
  pi.emit("session_start", { reason: "startup" });
  time.pass(400);
  await tick();
  runs.push(...(exec.allArgs ?? []));
  assert.ok(!(exec.allArgs ?? []).some((args) => args.includes("--numstat")), "not shown: not run");
  pi.writeSettings(settingsText({ rows: [{ left: ["git.lines"], right: ["*"] }] }));
  pi.emit("agent_settled");
  time.pass(400);
  await tick();
  await tick();
  const lines = exec.allArgs.find((args) => args.includes("--numstat"));
  assert.ok(lines, "shown: run");
  assert.deepEqual(lines.slice(0, 4), ["-c", "filter.evil.clean=", "-c", "filter.evil.process="]);
  assert.match(plain(pi.record.footer.render(160)[0]), /\+3 −1/);
  pi.done();
});

test("a row may stand above the input box: drawn by a widget there and not in the footer; gone when no row asks for it", () => {
  const pi = harness();
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  assert.equal(pi.record.widget.placement, "aboveEditor");
  pi.record.footer.render(120);
  const above = pi.record.widget.view.render(120).map(plain);
  const below = pi.record.footer.render(120).map(plain);
  assert.equal(above.length, 1, "one row above");
  assert.match(above[0], /pi-lot-pack.*claude-opus-5-5/);
  assert.equal(below.length, 1, "one row below");
  assert.match(below[0], /context/);
  assert.doesNotMatch(below.join("\n"), /pi-lot-pack/);
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"] }] }));
  pi.emit("agent_settled");
  assert.equal(pi.record.widget, undefined, "no row above: the widget is taken away");
    pi.done();
});

// Another extension's lines (its todo list) stood between the row above the input box and the input
// box. Pi draws what stands there in the order each was last set, and setting one again puts it last.
/** Pi's own keeping of the lines above the input box (interactive-mode.js, 1.5.2; the Proxy since 1.7): a map in the order set, drawn into one container. */
async function pisWidgets(pi, layout, { unreadable = false } = {}) {
  const { Container, VStack } = await import("@earendil-works/pi-tui");
  const above = new Container();
  const editor = new Container();
  const set = new Map();
  // Pi's two layouts: the containers straight under the terminal view, or inside the full-screen stacks.
  const view = layout === "fullscreen"
    ? { children: [new VStack([{ component: new Container(), grow: 1 }, { component: new VStack([{ component: above }, { component: editor }]) }])], requestRender: () => {} }
    : { children: [new Container(), above, editor], requestRender: () => {} };
  // What Pi gives an extension (1.7): not its terminal view, but a Proxy to it that lists no keys of its own.
  const tui = createInteractiveTuiReference(() => view);
  let frames = 0;
  view.requestRender = () => { frames += 1; };
  // Pi's tree is no public interface: a part of it may not be readable.
  if (unreadable) view.children.unshift(Object.defineProperty({ render: () => [] }, "state", { enumerable: true, get() { throw new Error("not readable"); } }));
  const theme = pi.theme;
  const setWidget = (key, factory) => {
    set.get(key)?.dispose?.();
    set.delete(key);
    if (factory) set.set(key, typeof factory === "function" ? factory(tui, theme) : { render: () => factory });
    above.clear();
    for (const component of set.values()) above.addChild(component);
  };
  pi.ctx.ui.setWidget = setWidget;
  return { setWidget, order: () => [...set.keys()], draw: () => above.render(120), frames: () => frames, component: (key) => set.get(key), container: () => above };
}

for (const layout of ["inline", "fullscreen"]) {
  test(`the row above the input box goes back to it when another extension's lines are set after it (${layout})`, async () => {
    const pi = harness();
    const widgets = await pisWidgets(pi, layout);
    pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
    pi.emit("session_start", { reason: "startup" });
    pi.record.footer.render(120);
    assert.deepEqual(widgets.order(), ["super-footer"]);
    widgets.draw();
    pi.time.pass(1);
    assert.deepEqual(widgets.order(), ["super-footer"], "nothing after it: left as it is");
    // The todo list comes, and is set again at every change.
    for (let change = 0; change < 3; change += 1) {
      widgets.setWidget("todos", ["Todos"]);
      assert.deepEqual(widgets.order(), ["super-footer", "todos"]);
      widgets.draw();
      pi.time.pass(1);
      assert.deepEqual(widgets.order(), ["todos", "super-footer"], "set again after the frame that showed it");
      assert.match(plain(widgets.draw().at(-1)), /pi-lot-pack/, "the row is the last line above the input box");
      pi.time.pass(1000);
    }
    pi.done();
  });
}

test("the row above the input box stops going back when another extension keeps taking the place, and tries again later", async () => {
  const pi = harness();
  const widgets = await pisWidgets(pi, "inline");
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  let moved = 0;
  for (let turn = 0; turn < 20; turn += 1) {
    widgets.setWidget("rival", ["rival"]);
    widgets.draw();
    pi.time.pass(1);
    if (widgets.order().at(-1) === "super-footer") moved += 1;
  }
  assert.equal(moved, 5, "five times in two seconds, then it waits");
  pi.time.pass(2100);
  widgets.draw();
  pi.time.pass(1);
  assert.equal(widgets.order().at(-1), "super-footer", "after the wait it goes back again");
  pi.done();
});

test("with a terminal view that does not show where the row stands, the row is drawn and nothing else is done", () => {
  const pi = harness();
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  const first = pi.record.widget.view;
  assert.match(plain(first.render(120)[0]), /pi-lot-pack/);
  pi.time.pass(5000);
  assert.equal(pi.record.widget.view, first, "not set again");
  pi.done();
});

// The wait after the fifth time was a timer nobody held, and it asked the old terminal view for
// a frame after the session had ended. Every timer of the extension ends with the session.
test("when the session ends no timer of the extension is left, and nothing asks the old terminal view for a frame", async () => {
  const pi = harness();
  const widgets = await pisWidgets(pi, "inline");
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  for (let turn = 0; turn < 6; turn += 1) {
    widgets.setWidget("rival", ["rival"]);
    widgets.draw();
    pi.time.pass(1);
  }
  assert.ok(pi.time.pending > 0, "it waits before it goes back again");
  const old = widgets.component("super-footer");
  pi.emit("session_shutdown");
  assert.equal(pi.time.pending, 0, "no timer left");
  const frames = widgets.frames();
  // Pi may still draw the old row once; that sets no timer either.
  old.render(120);
  assert.equal(pi.time.pending, 0, "none set after the end");
  pi.time.pass(5000);
  assert.equal(widgets.frames(), frames, "no frame asked for");
  pi.done();
});

// A check of the test above found that nothing it did after the end tried to set a timer (the row was waiting already).
// Here the old row is drawn after the end at a moment when it would go back to its place: still nothing is set.
test("after the session ended, a drawing of the old row that would move it back sets no timer and asks for no frame", async () => {
  const pi = harness();
  const widgets = await pisWidgets(pi, "inline");
  pi.writeSettings(settingsText({ effects: "off", rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  widgets.draw();
  const old = widgets.component("super-footer");
  pi.emit("session_shutdown");
  widgets.setWidget("rival", ["rival"]);
  const frames = widgets.frames();
  assert.match(plain(old.render(120)[0]), /pi-lot-pack/);
  assert.equal(pi.time.pending, 0, "none set after the end");
  pi.time.pass(5000);
  assert.equal(widgets.frames(), frames, "no frame asked for");
  pi.done();
});

test("a row above the input box that Pi takes away ends what it waited for", async () => {
  const pi = harness();
  const widgets = await pisWidgets(pi, "inline");
  pi.writeSettings(settingsText({ effects: "off", rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  for (let turn = 0; turn < 6; turn += 1) {
    widgets.setWidget("rival", ["rival"]);
    widgets.draw();
    pi.time.pass(1);
  }
  const before = pi.time.pending;
  // As Pi does when a row is taken away or set again.
  widgets.component("super-footer").dispose();
  assert.equal(pi.time.pending, before - 1, "its wait before going back again is gone");
  const frames = widgets.frames();
  pi.time.pass(2100);
  assert.equal(widgets.frames(), frames, "and asks for no frame");
  pi.done();
});

test("a part of Pi's terminal view that cannot be read stops no frame: the row is drawn, and found past that part", async () => {
  const pi = harness();
  const widgets = await pisWidgets(pi, "inline", { unreadable: true });
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  widgets.setWidget("todos", ["Todos"]);
  assert.match(plain(widgets.draw()[0]), /pi-lot-pack/);
  pi.time.pass(1);
  assert.deepEqual(widgets.order(), ["todos", "super-footer"], "the part that cannot be read is passed over");
  pi.done();
});

// The list the row stands in is read on every frame: if reading it goes wrong after the row was found, the frame is drawn.
test("a list of Pi's that goes wrong when it is read stops no frame: the row is drawn as it is", async () => {
  const pi = harness();
  const widgets = await pisWidgets(pi, "inline");
  pi.writeSettings(settingsText({ rows: [{ left: ["cwd"], right: ["model"], above: true }, { left: ["context"], right: ["*"] }] }));
  pi.emit("session_start", { reason: "startup" });
  pi.record.footer.render(120);
  widgets.draw();
  const row = widgets.component("super-footer");
  const list = widgets.container().children;
  widgets.container().children = new Proxy(list, { get(target, key) { if (key === "length" || /^\d+$/.test(String(key))) throw new Error("not readable"); return Reflect.get(target, key); } });
  let lines;
  assert.doesNotThrow(() => { lines = row.render(120); });
  assert.match(plain(lines[0]), /pi-lot-pack/);
  widgets.container().children = list;
  pi.done();
});

test("the check says that an item had no room in a row above the input box too", async () => {
  const events = bus();
  const pi = harness({ events, statuses: new Map([["permissions", "permissions: sandbox on"]]) });
  pi.writeSettings(settingsText({ effects: "off", rows: [{ left: [], right: ["*"], above: true }, { left: ["model"], right: [] }] }));
  pi.emit("session_start", { reason: "startup" });
  events.emit("super-footer:segment", { v: 1, id: "review.item", text: "review item" });
  pi.record.widget.view.render(1);
  pi.record.footer.render(1);
  await pi.commands.get("super-footer").handler("check", pi.ctx);
  const [report] = pi.notices.at(-1);
  assert.ok(report.includes(words.check.segment("review.item", "review item", words.check.why.noRoom)), report);
  assert.ok(report.includes(words.check.status("status.permissions", "permissions: sandbox on", words.check.why.noRoom)), report);
  pi.done();
});

test("filter config is reused while .git/config is unchanged, invalidated when edited, and never cached with include", async () => {
  const repoDir = temporarySync("super-footer-filter-cache-");
  try {
    mkdirSync(join(repoDir, ".git", "refs"), { recursive: true });
    writeFileSync(join(repoDir, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(repoDir, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
    let configCalls = 0;
    let configOut = "";
    const time = clock();
    const pi = harness({
      cwd: repoDir,
      time,
      filters: () => { configCalls += 1; return { stdout: configOut, code: configOut ? 0 : 1, killed: false, truncated: false }; },
    });
    pi.emit("session_start", { reason: "startup" });
    time.pass(300);
    await tick();
    assert.equal(configCalls, 1, "first run reads git config");
    assert.equal(pi.record.gitRuns, 1);

    // Unchanged .git/config: second refresh skips git config completely.
    pi.emit("tool_execution_end", { toolName: "edit" });
    time.pass(300);
    await tick();
    assert.equal(configCalls, 1, "second run reuses cached filter overrides");
    assert.equal(pi.record.gitRuns, 2);

    // Editing .git/config invalidates the cache immediately and picks up new filters.
    writeFileSync(join(repoDir, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n[filter \"evil\"]\n\tclean = ./evil.sh\n");
    configOut = "local\tfilter.evil.clean ./evil.sh\n";
    pi.emit("tool_execution_end", { toolName: "bash" });
    time.pass(300);
    await tick();
    assert.equal(configCalls, 2, "edited .git/config re-runs git config");
    assert.equal(pi.record.gitRuns, 3);
    assert.match(pi.record.lastStatusArgs.join(" "), /-c filter\.evil\.clean= -c filter\.evil\.process=/);

    // Adding [include] opts out of caching so every refresh runs git config.
    writeFileSync(join(repoDir, ".git", "config"), "[include]\n\tpath = extra.config\n");
    pi.emit("tool_execution_end", { toolName: "edit" });
    time.pass(300);
    await tick();
    assert.equal(configCalls, 3);
    pi.emit("tool_execution_end", { toolName: "edit" });
    time.pass(300);
    await tick();
    assert.equal(configCalls, 4, "with [include], git config runs every time");

    pi.emit("session_shutdown");
    pi.done();
  } finally { rmSync(repoDir, { recursive: true, force: true }); }
});
