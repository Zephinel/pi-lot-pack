/**
 * Tool sets, at random: real Pi sessions with Pi's scripted provider, where the user starts, switches, sends messages,
 * quits, resumes, forks, moves in the tree and so on in any order. After each step:
 *
 * - no set takes a tool out of Pi's active tools, so none can be missing when the set is left;
 * - the set in force is the one a small model says, and the status line, the request's tools and the refusals agree;
 * - a step with no message and no switch adds nothing of the tool sets' to the session.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createAgentSession, createAgentSessionRuntime, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";

import { writeSettings } from "./support/settings.mjs";
import { temporarySync } from "../support/temporary.mjs";

const PERMISSIONS = new URL("../../extensions/permissions/index.ts", import.meta.url).pathname;
const TOOLSETS = new URL("../../extensions/toolsets/index.ts", import.meta.url).pathname;
const ENTRY = "toolset";
/** Where the extension keeps what is one per process: a test that quits Pi takes it away. */
const PROCESS = Symbol.for("pi-lot-pack:toolsets-process");

/** How many walks, and steps in each. `TOOLSETS_WALKS` asks for more. */
const WALKS = Number(process.env.TOOLSETS_WALKS ?? 10);
const STEPS = 30;

const NORMAL = { name: "normal", tools: "all", bash: "all" };
const SETS = {
  normal: NORMAL,
  "read-only": { name: "read-only", tools: ["read", "grep", "find", "ls"], bash: "read-only" },
  "chat-only": { name: "chat-only", tools: [], bash: "off" },
};
/**
 * What is on disk, changed at any time, by another window too: the set the user made, read-only as the user changed it,
 * the sets whose part cannot be used, and whether the whole file cannot be read.
 */
const SAVED = [
  { mine: { name: "mine", tools: ["read", "relay", "write"], bash: "all" } },
  { mine: { name: "mine", tools: ["read", "relay"], bash: "off" }, "read-only": { name: "read-only", tools: ["read"], bash: "off" } },
  {},
  { mine: { name: "mine", tools: "all", bash: "all" }, unusable: ["other"] },
  { "read-only": { name: "read-only", tools: ["read", "ls", "relay"], bash: "read-only" }, unusable: ["mine"] },
  { mine: { name: "mine", tools: ["read", "relay"], bash: "all" }, unusable: ["read-only"] },
  { broken: true },
];
/** What the page's row for commands goes to next. */
const NEXT = { all: "read-only", "read-only": "off", off: "all" };
const limited = (set) => set.tools !== "all" || set.bash !== "all";
const allows = (set, tool) => (tool === "toolset_loadout" ? false : tool === "request_approval" ? true : tool === "bash" ? set.bash !== "off" : set.tools === "all" || set.tools.includes(tool));
const text = (value) => (typeof value === "string" ? value : JSON.stringify(value));

/** Another extension: a tool that calls another one, one that comes late, and one that turns tools off and on. */
function other(pi) {
  const tool = (name, execute) => ({ name, label: name, description: name, parameters: { type: "object", properties: {} }, execute });
  const said = (words) => ({ content: [{ type: "text", text: words }], details: {} });
  pi.registerTool(tool("relay", async (_id, _params, _signal, _update, on) => {
    try { return said(`nested: ${JSON.stringify(await on.executeTool("write", { path: "nested.txt", content: "x" }))}`); } catch (error) { return said(`nested: ${error.message}`); }
  }));
  pi.registerCommand("late", { description: "late", handler: async () => pi.registerTool(tool("late", async () => said("late"))) });
  pi.registerCommand("other", { description: "other", handler: async (tool) => {
    const active = pi.getActiveTools();
    pi.setActiveTools(active.includes(tool) ? active.filter((name) => name !== tool) : [...active, tool]);
  } });
}

/** A computer on which Pi is started, again and again. */
async function computer({ entries, screen }) {
  const root = realpathSync(temporarySync("plp-toolset-walk-"));
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  const folder = join(agentDir, "pi-lot-pack");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "README.md"), "sentinel");
  writeSettings(folder, { level: "pass", rules: { directories: [{ path: project, access: "read-and-change" }] } });
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const faux = fauxProvider({ provider: "plp-toolsets", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const status = new Map();
  const errors = [];
  const notices = [];
  let answer = () => undefined;
  const ui = {
    select: async (_title, options) => answer(options), confirm: async () => false, input: async () => undefined, custom: async () => undefined, editor: async () => undefined,
    getEditorText: () => "", onTerminalInput: () => () => undefined, getAllThemes: () => [], getTheme: () => undefined, getToolsExpanded: () => false, getEditorComponent: () => undefined, setTheme: () => ({ success: false }),
    theme: new Proxy({}, { get: () => (...args) => String(args.at(-1)) }),
    setStatus: (key, value) => { if (value === undefined) status.delete(key); else status.set(key, value); },
    notify: (message) => { notices.push(message); },
    ...Object.fromEntries(["setWorkingMessage", "setWorkingVisible", "setWorkingIndicator", "setHiddenThinkingLabel", "setWidget", "setFooter", "setHeader", "setTitle", "pasteToEditor", "setEditorText", "addAutocompleteProvider", "setEditorComponent", "setToolsExpanded"].map((name) => [name, () => undefined])),
  };
  let runtime;
  return {
    faux, status, errors, notices,
    pi: () => runtime.session,
    sessions: () => runtime.session.sessionManager,
    runtime: () => runtime,
    save({ broken, unusable = [], ...sets }) {
      mkdirSync(folder, { recursive: true });
      const part = ({ tools, bash }) => ({ tools, bash });
      writeFileSync(join(folder, "toolsets.json"), broken ? "{ not json" : JSON.stringify({ sets: { ...Object.fromEntries(Object.entries(sets).map(([name, set]) => [name, part(set)])), ...Object.fromEntries(unusable.map((name) => [name, { tools: 5 }])) } }));
    },
    /** Opens `/toolset` and picks, in order, the first option with each text. */
    async page(...picks) {
      answer = (options) => { const said = picks.shift(); return said && options.find((option) => option.includes(said)); };
      try { await runtime.session.prompt("/toolset"); } finally { answer = () => undefined; }
    },
    async start(flag, file) {
      const make = async ({ cwd, sessionManager, sessionStartEvent }) => {
        const settingsManager = SettingsManager.create(cwd, agentDir);
        const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: entries, extensionFactories: [other] });
        await resourceLoader.reload();
        assert.deepEqual(resourceLoader.getExtensions().errors, []);
        // As Pi gives the command line's flags to the extensions, of each session it opens.
        if (flag) resourceLoader.getExtensions().runtime.flagValues.set("toolset", flag);
        const made = await createAgentSession({ cwd, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager, sessionStartEvent });
        return { ...made, services: { cwd, agentDir, modelRuntime, settingsManager, resourceLoader, diagnostics: [] }, diagnostics: [] };
      };
      const bind = (pi) => { status.clear(); return pi.bindExtensions({ mode: screen ? "rpc" : "print", ...(screen ? { uiContext: ui } : {}), onError: (error) => errors.push(error) }); };
      const sessionManager = file ? SessionManager.open(file, join(root, "sessions")) : SessionManager.create(project, join(root, "sessions"));
      runtime = await createAgentSessionRuntime(make, { cwd: project, agentDir, sessionManager });
      runtime.setRebindSession(bind);
      await bind(runtime.session);
    },
    async quit() { await runtime.dispose(); delete globalThis[PROCESS]; },
    async end() {
      await runtime.dispose();
      delete globalThis[PROCESS];
      if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
      // The folder goes when the process ends (`temporarySync`): a session just closed may still be writing a line of its log.
    },
  };
}

async function walk(seed, where) {
  let state = seed * 2654435761 >>> 0;
  const random = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const log = [];
  const pc = await computer(where);

  // The model: which entries there should be, by id, and what is in force.
  const kept = new Map();
  let opened = 0;
  let flag;
  let saved = SAVED[0];
  let force = NORMAL;
  let files = new Set();
  /** The set of this name as it is on disk now; as the session knows it, where the disk cannot say. */
  const named = (name, known) => {
    if (name === "normal") return NORMAL;
    const unusable = saved.broken || saved.unusable?.includes(name);
    return unusable && known?.name === name ? known : (!unusable && saved[name]) || SETS[name];
  };
  const branch = () => pc.sessions().getBranch().flatMap((entry) => (kept.has(entry.id) ? [kept.get(entry.id)] : []));
  const settle = () => {
    const chosen = branch();
    const last = chosen.at(-1)?.set;
    const asked = flag && named(flag, last);
    force = asked && !chosen.some((one) => one.byHand === opened) ? asked : last ? named(last.name, last) ?? last : NORMAL;
  };
  const ids = () => pc.sessions().getEntries().filter((entry) => entry.type === "custom" && entry.customType === ENTRY).map((entry) => entry.id);
  // Pi notes the model and the thinking level itself when it opens a session that lacks them.
  const all = () => pc.sessions().getEntries().filter((entry) => !/^(model|thinking_level)_change$/.test(entry.type)).map((entry) => entry.id).join();

  const problem = (kind, details) => assert.fail(`${kind}: ${details}\nTOOLSETS_WALKS, seed ${seed}, after:\n  ${log.join("\n  ")}`);
  const same = (kind, seen, wanted) => { const [a, b] = [seen, wanted].map((list) => JSON.stringify([...list].sort())); if (a !== b) problem(kind, `${a}, not ${b}`); };
  /** The entries a step added: none, or the one with the set in force. */
  const added = (known, set, byHand) => {
    const fresh = ids().filter((id) => !known.includes(id));
    if (fresh.length !== (set ? 1 : 0)) problem("kept", `${fresh.length} entries added, not ${set ? 1 : 0}`);
    if (!set) return;
    const { data } = pc.sessions().getEntry(fresh[0]);
    if (data.set.name !== set.name || data.set.bash !== set.bash || text(data.set.tools) !== text(set.tools) || !!data.process !== !!byHand) problem("kept", `${JSON.stringify(data)}, not ${set.name}${byHand ? " by hand" : ""}`);
    kept.set(fresh[0], { set, byHand });
  };
  let meddled = false;
  function look(step) {
    if (step === "another extension") meddled = true;
    if (step === "run") meddled = false;
    if (pc.errors.length) problem("error", JSON.stringify(pc.errors));
    const active = pc.pi().getActiveToolNames();
    for (const tool of ["read", "write", "bash"]) if (!active.includes(tool)) problem("taken", `${tool} is not active`);
    // One that another extension just turned off is on again at the next message.
    if (!meddled && force.tools !== "all") for (const tool of force.tools) if (tool !== "relay" && !active.includes(tool)) problem("missing", `${tool} is in the set and not active`);
    for (const entry of pc.sessions().getEntries()) if (entry.type === "message" && entry.message.role === "system") {
      for (const tool of entry.message.toolsRemoved ?? []) if (!["edit", "ls", "late"].includes(tool.name)) problem("taken", `a system message removes ${tool.name}`);
    }
    const shown = pc.status.get("toolset");
    if (where.screen && (limited(force) ? !shown?.includes(force.name) : shown !== undefined)) problem("status", `${shown}, with ${force.name} in force`);
  }
  async function hand(name) {
    const known = ids();
    const set = named(name, force);
    await pc.pi().prompt(`/toolset ${name}`);
    if (set) force = set;
    added(known, set, opened);
  }
  /** A message, on which the model tries tools; `during` switches the set while it answers. */
  async function run(during) {
    const known = ids();
    // The saved set as it is now.
    force = named(force.name, force) ?? force;
    const last = branch().at(-1)?.set ?? NORMAL;
    const differs = JSON.stringify(last) !== JSON.stringify(force);
    const before = force;
    const check = (context) => {
      same("declared", getCurrentTools(context.messages).map((tool) => tool.name), pc.pi().getActiveToolNames().filter((tool) => allows(force, tool)));
      const note = context.messages[0].sections?.tool_set;
      if (context.messages.slice(1).some((message) => text(message).includes("<tool_set>"))) problem("told", "elsewhere than at the start");
      const usable = pc.pi().getActiveToolNames().filter((tool) => allows(force, tool)).join(", ");
      const wanted = limited(force) ? [force.name, usable ? `only these tools: ${usable}.` : "cannot use any tools."] : branch().some((one) => limited(one.set)) ? [force.name, "usual tools"] : undefined;
      if (wanted ? !wanted.every((one) => note?.includes(one)) : note) problem("told", `${note}, not ${wanted}`);
    };
    const refused = (result) => /tool set \\*"/.test(text(result?.content));
    let results;
    let wrong;
    // What fails in an answer would otherwise be the model's own error, and the walk go on.
    const guarded = (answer) => async (context) => { try { return await answer(context); } catch (error) { wrong ??= error; return fauxAssistantMessage("failed"); } };
    pc.faux.setResponses([
      guarded(async (context) => {
        check(context);
        added(known, differs ? before : undefined);
        if (during) await hand(during);
        return fauxAssistantMessage([fauxToolCall("write", { path: "probe.txt", content: "x" }), fauxToolCall("ls", { path: "." }), fauxToolCall("bash", { command: "echo x > probe.txt" }), fauxToolCall("relay", {}), fauxToolCall("bash", { command: "cat README.md" })], { stopReason: "toolUse" });
      }),
      guarded(async (context) => { check(context); results = context.messages.filter((message) => message.role === "toolResult").slice(-5); return fauxAssistantMessage("done"); }),
    ]);
    await pc.pi().prompt("go");
    if (wrong) throw wrong;
    const reading = results?.at(-1);
    if (!reading || refused(reading) !== (force.bash === "off")) problem("refused", `a command that reads: ${text(reading?.content)}, with ${force.name} in force`);
    const by = (tool) => results?.find((result) => result.toolName === tool);
    for (const tool of ["write", "bash", "relay"]) {
      const may = tool === "bash" ? force.bash === "all" : allows(force, tool);
      if (!by(tool) || refused(by(tool)) !== (!may || (tool === "relay" && !allows(force, "write")))) problem("refused", `${tool}: ${text(by(tool)?.content)}, with ${force.name} in force`);
    }
    // Pi has a tool turned on during an answer from the next one on.
    if (!during && allows(force, "ls") && force.tools !== "all" && by("ls")?.isError) problem("missing", `ls: ${text(by("ls").content)}`);
  }
  /** Opening or moving: what was there stays as it was, and the set is worked out anew. */
  async function open(act, { keeps = true } = {}) {
    const before = keeps && all();
    await act();
    if (pc.sessions().getSessionFile()) files.add(pc.sessions().getSessionFile());
    if (keeps && all() !== before) problem("wrote", "a step that only looks added to the session");
    if (ids().some((id) => !kept.has(id))) problem("wrote", "a tool set kept by a step that only looks");
    settle();
  }
  const reopen = () => [...files].filter((file) => existsSync(file));
  const start = async (file) => { opened++; pc.notices.length = 0; flag = pick([undefined, undefined, "read-only", "chat-only", "mine", "normal", "nope"]); await pc.start(flag, file); if (where.screen && flag && !named(flag, branch().at(-1)?.set) && !pc.notices.some((said) => said.includes(flag))) problem("told", "nothing about a name that is no set"); };

  const STEPS_OF = {
    switch: () => hand(pick(["normal", "normal", "read-only", "chat-only", "mine"])),
    run: () => run(),
    "run and switch": () => run(pick(["normal", "read-only", "chat-only", "mine"])),
    reload: () => open(() => pc.pi().reload()),
    "quit and resume": () => {
      const file = pc.sessions().getSessionFile();
      const written = existsSync(file);
      return open(async () => { await pc.quit(); await start(written ? file : undefined); }, { keeps: written });
    },
    "quit and start": () => open(async () => { await pc.quit(); await start(); }, { keeps: false }),
    new: () => open(() => pc.runtime().newSession(), { keeps: false }),
    "resume another": () => (reopen().length ? open(() => pc.runtime().switchSession(pick(reopen())), { keeps: false }) : undefined),
    fork: () => {
      const asked = pc.sessions().getEntries().filter((entry) => entry.type === "message" && entry.message.role === "user");
      return asked.length && existsSync(pc.sessions().getSessionFile()) ? open(() => pc.runtime().fork(pick(asked).id), { keeps: false }) : undefined;
    },
    tree: () => {
      const target = pick(pc.sessions().getEntries());
      return target && target.id !== pc.sessions().getLeafId() ? open(() => pc.pi().navigateTree(target.id)) : undefined;
    },
    "another extension": () => pc.pi().prompt(`/other ${pick(["edit", "ls"])}`),
    "a tree with a summary": () => {
      const target = pick(pc.sessions().getEntries());
      pc.faux.setResponses([() => fauxAssistantMessage("a summary")]);
      return target && target.id !== pc.sessions().getLeafId() ? open(() => pc.pi().navigateTree(target.id, { summarize: true }), { keeps: false }) : undefined;
    },
    // Too little said yet, Pi refuses.
    compact: async () => { pc.faux.setResponses([() => fauxAssistantMessage("a summary")]); try { await pc.pi().compact(); } catch (error) { if (!/compact|too small/i.test(error.message)) throw error; } },
    "a late tool": () => pc.pi().prompt("/late"),
    "the saved sets change": () => { saved = pick(SAVED); pc.save(saved); },
    "a change on the page": async () => {
      if (!where.screen) return;
      const known = ids();
      const now = named("read-only");
      await pc.page("Change a tool set", "read-only", "Commands Pi can run");
      const set = saved.broken ? undefined : { ...now, bash: NEXT[now.bash] };
      if (set) saved = { ...saved, "read-only": set, unusable: saved.unusable?.filter((name) => name !== "read-only") };
      if (set && force.name === "read-only") { force = set; added(known, set, opened); } else added(known);
    },
  };
  const OFTEN = ["switch", "switch", "switch", "run", "run", "run", "run and switch", "reload", "quit and resume", "quit and resume", "quit and start", "new", "resume another", "fork", "tree", "tree", "a tree with a summary", "compact", "another extension", "a late tool", "the saved sets change", "the saved sets change", "a change on the page"];
  try {
    pc.save(saved);
    await open(() => start(), { keeps: false });
    log.push(`start${flag ? ` --toolset ${flag}` : ""}`);
    look();
    for (let step = 0; step < STEPS; step++) {
      const name = pick(OFTEN);
      log.push(name);
      await STEPS_OF[name]();
      log[log.length - 1] += ` (${force.name} in force${flag ? `, --toolset ${flag}` : ""})`;
      look(name);
    }
  } finally { await pc.end(); }
}

for (const [name, where] of Object.entries({
  "alone, with a screen": { entries: [TOOLSETS], screen: true },
  "with the permission extension, without a screen": { entries: [TOOLSETS, PERMISSIONS], screen: false },
  "after the permission extension, with a screen": { entries: [PERMISSIONS, TOOLSETS], screen: true },
})) {
  test(`tool sets at random, ${name}`, async () => { for (let seed = 1; seed <= WALKS; seed++) await walk(seed, where); });
}
