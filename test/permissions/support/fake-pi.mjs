// A scripted Pi host for journey tests: real temporary directories, a fake ExtensionAPI and UI.
import { mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { createPermissions } from "../../../extensions/permissions/runtime.ts";
import { createDiagnosticsState } from "../../../src/permissions/storage/diagnostics.ts";
import { createToolsets } from "../../../extensions/toolsets/index.ts";
import { sessionOf } from "./session.mjs";
import { layoutOf, mergeSettings, readSettings } from "./settings.mjs";
import { settled, tick, until } from "../../support/time.mjs";
import { temporary as ownFolder } from "../../support/temporary.mjs";

/** The sessions this file started and that were not closed. */
const open = new Set();
// Once the file's tests are done, each session still open closes, as Pi closes it when it quits, and stops what it
// started, such as a sandbox: a test that failed before its own last line left one, and the file would never end.
// One that fails to close does not keep the others open.
after(async () => { for (const host of [...open]) { try { await host.fire("session_shutdown", { reason: "quit" }); } catch { /* the next still closes */ } } });
/** How many sessions this file started are still open. */
export const openSessions = () => open.size;

/** The file Pi records for a tool this extension registers. */
export const OWN_ENTRY = fileURLToPath(new URL("../../../extensions/permissions/index.ts", import.meta.url));
export const TOOLSETS_ENTRY = fileURLToPath(new URL("../../../extensions/toolsets/index.ts", import.meta.url));

export const builtin = (name, properties = { path: { type: "string" } }) =>
  ({ name, description: name, parameters: { type: "object", properties }, sourceInfo: { source: "builtin", path: `builtin:${name}` } });
export const BUILTINS = [builtin("read"), builtin("write"), builtin("edit"), builtin("ls"), builtin("grep"), builtin("find"), builtin("bash", { command: { type: "string" } })];

/** A machine: a home with a runtime directory, and a project with a few files, in a folder test/support/temporary.mjs takes away. */
export async function machine() {
  const root = await realpath(await ownFolder("plp-journey-"));
  const home = join(root, "home");
  const project = join(root, "work", "project");
  const outside = join(root, "work", "outside");
  const runtimeDir = join(home, ".pi", "agent", "pi-lot-pack");
  const temporary = join(root, "tmp");
  // In place of /tmp, so that a test does not depend on where this computer keeps its temporary files.
  const shared = join(root, "shared");
  for (const directory of [join(project, ".git"), join(project, "src"), outside, runtimeDir, temporary, shared, join(home, ".ssh")]) await mkdir(directory, { recursive: true });
  for (const [file, text] of [[join(project, "README.md"), "x"], [join(project, "src", "a.ts"), "x"], [join(project, ".env"), "SECRET=1"], [join(outside, "a.txt"), "x"], [join(outside, "b.txt"), "x"]]) await writeFile(file, text);
  // `settings`: the saved settings; `folder`: where the extension keeps its files.
  return { root, home, project, outside, runtimeDir, temporary, shared, settings: layoutOf(runtimeDir).snapshot, folder: layoutOf(runtimeDir).root };
}

/**
 * Starts one Pi process on a machine. `answer(title, options)` plays the user: it returns the
 * label to pick, or undefined for Esc.
 */
/**
 * `flags`: the command line's flags of this run, `{ name: value }`, given to this runtime only as Pi gives them to the run's
 * own session (`main.ts`, `extensionFlagValues`); each Pi started here is a runtime of its own, as a subagent's session is.
 * `toolsets`: the tool sets extension is installed too, loaded `first` (as the package lists it) or `last` (as two packages
 * installed apart may load), or not at all (`false`). `sessionManager`: another Pi's, as the extensions loaded again by
 * /reload get the session's own.
 */
export async function startPi(box, { piFolder = join(box.home, ".pi", "agent"), cwd = box.project, hasUI = true, mode = "rpc", tools = BUILTINS, sessionId = "s1", reason = "startup", answer = () => undefined, responders, sessionFile = true, model, thinkingLevel, modelRegistry, sandbox, settle = true, flags = {}, packageRoot, environment, toolsets = "first", sessionManager, diagnostics } = {}) {
  /** Each event's handlers, in the order the extensions registered them, as Pi runs them. */
  const handlers = new Map();
  const commands = new Map();
  const events = [];
  const listening = new Map();
  const ui = {
    selects: [], notices: [], confirms: [], status: new Map(), showing: 0, maxShowing: 0, answer,
    async select(title, options, opts) {
      ui.showing++; ui.maxShowing = Math.max(ui.maxShowing, ui.showing);
      ui.selects.push({ title, options });
      await tick();
      try { return await ui.answer(title, options, opts); } finally { ui.showing--; }
    },
    inputs: [], typed: [],
    async input(title) { ui.inputs.push(title); return ui.typed.shift(); },
    agree: false,
    async confirm(title, message) { ui.confirms.push({ title, message }); return ui.agree; },
    notify(message, type = "info") { ui.notices.push({ message, type }); },
    // Pi's editor: what the user is writing.
    editorText: "",
    getEditorText() { return ui.editorText; },
    setEditorText(text) { ui.editorText = text; },
    setStatus(key, text) { if (text === undefined) ui.status.delete(key); else ui.status.set(key, text); },
    // Lines under the editor, made at once as Pi makes them; what has the focus is Pi's editor unless a test says otherwise.
    widgets: new Map(),
    focused: { getText: () => "", setText() {} },
    setWidget(key, content, options) {
      if (content === undefined) { ui.widgets.delete(key); return; }
      const screen = { requestRender() {}, getFocusedComponent: () => ui.focused };
      ui.widgets.set(key, { options, component: typeof content === "function" ? content(screen, { fg: (_color, text) => text, bold: (text) => text }) : { render: () => content } });
    },
    widget(key) { return ui.widgets.get(key)?.component.render(80).join("\n"); },
    listeners: new Set(),
    onTerminalInput(handler) { ui.listeners.add(handler); return () => { ui.listeners.delete(handler); }; },
    /** A key pressed in the terminal: true when a listener took it. */
    press(data) { for (const listener of [...ui.listeners]) if (listener(data)?.consume) return true; return false; },
  };
  // A test that draws the terminal sets `custom`. The lists of the pages (list-view.ts) are answered like Pi's own
  // dialog, through `select`, with the same options; every other view goes to the test's own handler, and the lists too
  // when the handler says `lists: true`. The extension's one view (screen.ts) is driven: each thing it would show is
  // handed over as if it were a view of its own, unless the handler says `whole: true` and draws the one view itself.
  let drawn;
  // A list's answer is the place of what was picked, as the list in the terminal gives it.
  const one = (factory, options) => (factory.list && !drawn.lists ? ui.select(factory.list.title, factory.list.options, { list: factory.list }).then((label) => {
    // `{ remove: key }`: the user pressed d on that row. Pi's own dialog has no such key, so only here.
    if (label?.remove !== undefined) return label;
    const at = factory.list.options.indexOf(label ?? "");
    return at === -1 ? undefined : at < factory.list.items ? { item: at, key: factory.list.keys[at] } : { action: at - factory.list.items };
  }) : drawn(factory, options));
  Object.defineProperty(ui, "custom", {
    enumerable: true,
    get: () => drawn && ((factory, options) => (factory.screen && !drawn.whole ? factory.screen.drive((view) => one(view, options)) : one(factory, options))),
    set: (handler) => { drawn = handler; },
  });
  // Made before the extension loads: as in Pi, it may register a tool while it loads.
  // `registered`: the tools that take a place the model sees at once (this extension's bash); a tool registered inactive,
  // as the ask-for-approval tool is, is in `inactive` and shown once activated, as in Pi. A tool that only says which tools
  // to hide from the model, and hides itself, is in `loadouts`: active, never seen.
  const host = { sent: [], tools, registered: [], inactive: [], loadouts: [], active: new Set(tools.map((tool) => tool.name)), flags: new Map(), flagValues: new Map() };
  // The session's messages and the extensions' entries, newest last, as Pi's session manager gives them.
  const branch = [];
  const session = sessionOf(branch);
  /** Adds an entry after the last one, as Pi does. */
  const append = (entry) => { branch.push({ ...entry, id: `m${branch.length}`, parentId: branch.findLast(({ id }) => id !== undefined)?.id ?? null, timestamp: new Date().toISOString() }); session.keep(); };
  const pi = {
    // As Pi's loader does: a flag's default until the command line's value is applied; a flag not registered reads as undefined.
    registerFlag: (name, options) => { host.flags.set(name, options); if (options.default !== undefined && !host.flagValues.has(name)) host.flagValues.set(name, options.default); },
    getFlag: (name) => (host.flags.has(name) ? host.flagValues.get(name) : undefined),
    on: (event, handler) => {
      const list = handlers.get(event) ?? [];
      handlers.set(event, [...list, handler]);
      return () => handlers.set(event, (handlers.get(event) ?? []).filter((one) => one !== handler));
    },
    shortcuts: new Map(),
    registerShortcut: (key, options) => pi.shortcuts.set(key, options),
    // Each command once: a second one of the same name would not be the one the user runs.
    registerCommand: (name, options) => { if (commands.has(name)) throw new Error(`/${name} registered twice`); commands.set(name, options); },
    getAllTools: () => host.tools,
    // As Pi does: an extension's tool takes the place of Pi's own of that name, with the extension's file as its source.
    registerTool: (tool) => {
      const defined = { ...tool, sourceInfo: { source: "local", path: OWN_ENTRY } };
      if (tool.defaultActive === false) host.inactive.push(defined);
      else { (tool.prepareLoadout ? host.loadouts : host.registered).push(defined); host.active.add(tool.name); }
      host.tools = [defined, ...host.tools.filter((item) => item.name !== tool.name)];
    },
    getActiveTools: () => [...host.active],
    setActiveTools: (names) => { host.active = new Set(names.filter((name) => host.tools.some((tool) => tool.name === name))); },
    sendMessage: (message, options) => { host.sent.push({ ...message, options }); },
    // Pi's event bus: what was said is kept for the tests, and each listener of its channel hears it.
    events: {
      emit: (channel, payload) => { events.push({ channel, payload }); for (const listener of [...(listening.get(channel) ?? [])]) listener(payload); },
      on: (channel, listener) => { listening.set(channel, [...(listening.get(channel) ?? []), listener]); return () => listening.set(channel, (listening.get(channel) ?? []).filter((one) => one !== listener)); },
    },
    appendEntry: (type, data) => { (host.saved ??= []).push(data); const entry = { type: "custom", customType: type, data }; host.entries = [...(host.entries ?? []), entry]; append(entry); },
  };
  const context = { cwd, hasUI, mode, ui, signal: undefined, model, thinkingLevel, modelRegistry, isProjectTrusted: () => true, hasPendingMessages: () => false, sessionManager: sessionManager ?? { getSessionId: () => sessionId, getSessionFile: () => (sessionFile ? `/sessions/${sessionId}.jsonl` : undefined), ...session } };
  // The waiting box shows after 0.3 seconds here, not 2: the tests' models answer when a test says, and two calls
  // waiting 2 seconds each would meet the model's 4-second limit.
  // PLP_DIAGNOSTICS=1 runs any test file with permission diagnostics on: every result must be the one without them.
  if (process.env.PLP_DIAGNOSTICS === "1" && !diagnostics) { createDiagnosticsState(layoutOf(box.runtimeDir)).enable(); diagnostics = { random: () => 0 }; }
  const loadToolsets = () => createToolsets(pi, { runtimeDir: box.runtimeDir, home: box.home, sessions: join(box.root, "pure-pi-sessions") });
  const toolsetsFirst = toolsets === "first" ? loadToolsets() : undefined;
  const permissions = createPermissions(pi, { runtimeDir: box.runtimeDir, ...(piFolder ? { piFolder } : {}), home: box.home, temporary: [box.temporary], shared: { change: [box.shared], read: [box.temporary] }, responders, sandbox, thinkingDelay: 300, searchMs: 0, ...(packageRoot ? { packageRoot } : {}), ...(environment ? { environment } : {}), ...(diagnostics ? { diagnostics } : {}) });
  const toolsetsLoaded = toolsetsFirst ?? (toolsets === "last" ? loadToolsets() : undefined);
  // As Pi applies the command line's values once the extensions are loaded: a boolean flag given is true.
  for (const [name, value] of Object.entries(flags)) if (host.flags.has(name)) host.flagValues.set(name, host.flags.get(name).type === "boolean" ? true : value);
  /**
   * The handlers of `event` one after the other, as Pi runs them: each waits for the one before only when that one gave a
   * promise, so that what is synchronous stays so. `step` takes a handler's result and says whether to stop there.
   */
  const inTurn = (list, invoke, step, done) => {
    const from = (at) => {
      for (; at < list.length; at++) {
        const result = invoke(list[at]);
        if (result && typeof result.then === "function") return result.then((value) => (step(value) ? value : from(at + 1)));
        if (step(result)) return result;
      }
      return done();
    };
    return from(0);
  };
  /** An event as Pi's runner sends it: a call stops at the first block, the request's messages go from one to the next, others run all. */
  const emit = (event, payload = {}) => {
    if (event === "session_shutdown") open.delete(host);
    const list = handlers.get(event) ?? [];
    if (event === "tool_call") {
      let last;
      const called = { type: event, ...payload };
      return inTurn(list, (fn) => fn(called, context), (result) => { if (result) last = result; return result?.block === true; }, () => last);
    }
    if (event === "context_with_system") {
      let messages = payload.messages;
      return inTurn(list, (fn) => fn({ type: event, ...payload, messages }, context), (result) => { messages = result?.messages ?? messages; return false; }, () => (messages === payload.messages ? undefined : { messages }));
    }
    let last;
    const fired = { type: event, ...payload };
    return inTurn(list, (fn) => fn(fired, context), (result) => { if (result !== undefined) last = result; return false; }, () => last);
  };
  Object.assign(host, {
    /** Another extension says something on Pi's event bus. */
    emitBus: (channel, payload) => pi.events.emit(channel, payload),
    ui, events, permissions, toolsets: toolsetsLoaded, context, commands, shortcuts: pi.shortcuts,
    /** Lets the session start, the rules load and the first-run question, if any, be answered. */
    // Until the files are read, however slow the machine, then until nothing is left to do.
    async settle() { await until(() => permissions.loaded(), "the session's files read"); await settled(); },
    /** A tool call. Resolves to `undefined` when it may run, or to the block. */
    call(toolName, input, toolCallId = `call-${++host.calls}`, extra = {}) { return emit("tool_call", { toolName, input, toolCallId, ...extra }); },
    bash: (command) => host.call("bash", { command }),
    async command(args) { await commands.get("permissions").handler(args, context); return ui.notices.at(-1)?.message; },
    /**
     * Opens `/permissions <args>` and picks, in order, the first option containing each text. Returns the titles shown.
     * A pick `{ tool }` opens that tool from the tools list, going into Done first when it is there.
     */
    async page(args, ...picks) {
      const from = ui.selects.length;
      const previous = ui.answer;
      ui.answer = (_title, options) => {
        const text = picks.shift();
        if (text === undefined) return undefined;
        // A pick can be a function of the dialog, for a test that acts while it is open; what it returns is the answer.
        if (typeof text === "function") return text(_title, options);
        if (typeof text === "object") {
          const row = options.find((option) => option === text.tool || option.startsWith(`${text.tool} `));
          if (row) return row;
          picks.unshift(text);
          return options.find((option) => option.startsWith("Done ("));
        }
        return options.find((option) => option.includes(text));
      };
      try { await commands.get("permissions").handler(args, context); } finally { ui.answer = previous; }
      return ui.selects.slice(from);
    },
    /** The tools' rows that say what a model suggested after reading the code, from the list and from Done. */
    async suggested() {
      const shown = await host.page("tools", "Done (");
      return shown.slice(0, 2).flatMap((dialog) => dialog.options).filter((option) => option.includes(" · suggests:"));
    },
    /** A tool's page, from the list that holds it: the dialogs from that list on. */
    async toolPage(name, ...picks) {
      const shown = await host.page("tools", { tool: name }, ...picks);
      const at = shown.findIndex((dialog) => dialog.options.some((option) => option === name || option.startsWith(`${name} `)));
      return shown.slice(Math.max(0, at));
    },
    fire: emit,
    /** The user says something: a message in the session, as Pi records it. */
    say(message) { append({ type: "message", message: { role: "user", content: [{ type: "text", text: message }], timestamp: Date.now() } }); },
    calls: 0,
    /** Where the bash Pi had when the session started came from: `builtin`, or `local` for this extension's. */
    bashAtStart: host.tools.find((tool) => tool.name === "bash")?.sourceInfo?.source,
  });
  open.add(host);
  emit("session_start", { reason });
  /** The same, once the handler returned and before anything it started went on: what Pi's first request would copy. */
  host.bashAfterStart = host.tools.find((tool) => tool.name === "bash")?.sourceInfo?.source;
  // `settle: false`: the user writes at once, before this extension has read its files.
  if (settle) await host.settle();
  return host;
}

/** Saved settings that trust the project, so the first-run question is not due; what else is saved stays. */
export const trusting = async (box, level = "balanced") => {
  const rules = readSettings(box.runtimeDir).rules ?? {};
  mergeSettings(box.runtimeDir, { level, rules: { ...rules, directories: [...(rules.directories ?? []).filter((item) => item.path !== box.project), { path: box.project, access: "read-and-change" }] } });
};

/** What the log files hold, the days', in name order. */
export async function logText(box) {
  const directory = layoutOf(box.runtimeDir).logs;
  const names = (await readdir(directory).catch(() => [])).filter((name) => /^log(\.[\w-]+)?\.jsonl$/.test(name)).sort();
  return (await Promise.all(names.map((name) => readFile(join(directory, name), "utf8")))).join("");
}
