// A real Pi session pushes itself to a location, with Pi's scripted provider and a Git repository here: nothing goes
// over the network. Its own test file: the pusher serves the whole process (`push.ts`).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createAgentSessionFromServices, createAgentSessionRuntime, createAgentSessionServices, initTheme, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";

import { piScreen } from "../../../test/permissions/support/pi-screen.mjs";
import { temporarySync } from "../../../test/support/temporary.mjs";
import { settled, until } from "../../../test/support/time.mjs";
import { updateConfig } from "../config.ts";
import { words } from "../copy.ts";
import { gitDriver } from "../drivers/git.ts";
import { syncSessions } from "../session-run.ts";
import { folderOf } from "../sessions.ts";
import { holdRunLock } from "./lock.mjs";

const SYNC = new URL("../index.ts", import.meta.url).pathname;

/**
 * Pi in `project` on a computer whose agent folder is `agentDir`, as a new Pi process: a new session, or with `resume`
 * the one `pi -c` takes. With `screen`, its extensions draw on it, and Pi opens another session as its terminal view does.
 */
async function startPi(agentDir, project, { resume = false, screen } = {}) {
  delete globalThis[Symbol.for("pi-lot-pack.sync.session-pusher.v2")];
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const faux = fauxProvider({ provider: "plp-sync", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const create = async ({ cwd, sessionManager, sessionStartEvent }) => {
    const services = await createAgentSessionServices({
      cwd, agentDir, modelRuntime, settingsManager: SettingsManager.create(cwd, agentDir),
      resourceLoaderOptions: { noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [SYNC] },
    });
    assert.deepEqual(services.resourceLoader.getExtensions().errors, []);
    return { ...await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, model: faux.getModel() }), services, diagnostics: services.diagnostics };
  };
  // In Pi's own sessions folder, as `pi` keeps them.
  const runtime = await createAgentSessionRuntime(create, { cwd: project, agentDir, sessionManager: resume ? SessionManager.continueRecent(project) : SessionManager.create(project) });
  const bind = () => runtime.session.bindExtensions({
    ...(screen ? { mode: "tui", uiContext: screen } : { mode: "print" }), onError: ({ error }) => { failures.push(error); },
    commandContextActions: { switchSession: (path, options) => runtime.switchSession(path, options) },
  });
  const failures = [];
  runtime.setRebindSession(bind);
  await bind();
  return {
    runtime, faux, failures,
    get pi() { return runtime.session; },
    get sessionManager() { return runtime.session.sessionManager; },
    /** Says `words`; the model answers `answer`, or what `answer` gives for what it was sent. */
    say: async (words, answer) => { faux.setResponses([typeof answer === "function" ? async (context) => fauxAssistantMessage(await answer(context)) : fauxAssistantMessage(answer)]); await runtime.session.prompt(words); },
    quit: () => runtime.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }),
  };
}

/** Computer A runs Pi in a project, and syncs its sessions with a Git repository here; computer B syncs with it too. */
async function world() {
  const root = realpathSync(temporarySync("sync-real-pi-"));
  const url = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
  const options = { url, branch: "main" };
  const agentDir = join(root, "a");
  const project = join(root, "project");
  mkdirSync(project, { recursive: true });
  const b = join(root, "b");
  for (const dir of [agentDir, b]) updateConfig(dir, (config) => ({ ...config, targets: { home: { type: "git", label: "Home", options, joined: [], sessions: true } } }));
  const { pi, faux, sessionManager, say, quit } = await startPi(agentDir, project);
  const key = () => {
    const file = sessionManager.getSessionFile();
    return `_sync/sessions/${file.split("/").slice(-2).join("/")}`;
  };
  /** The session as the location holds it; none yet. */
  const held = () => {
    try { return execFileSync("git", ["--git-dir", url, "show", `main:${key()}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return undefined; }
  };
  return {
    agentDir, url, project, b, pi, faux, held, say, quit, sessionManager,
    /** The session as B has it. */
    heldByB: () => readFileSync(join(b, key().replace("_sync/", "")), "utf8"),
    /** B syncs its sessions with the location. */
    fetchedByB: () => syncSessions({ choice: true, agentDir: b, targetId: "home", backend: gitDriver.create(options, { folder: join(b, "work") }), message: "sessions" }),
  };
}

test("a real Pi whose turns all found another sync running pushes them once it ends, with no turn after; Pi quitting pushes nothing more", async () => {
  const { agentDir, url, pi, say, held, quit, fetchedByB, heldByB } = await world();
  try {
    const release = await holdRunLock(agentDir);
    await say("first", "one");
    await say("second", "two");
    assert.equal(held(), undefined, "both runs found the lock held");
    await release();
    // No Pi event from here on: the later try pushes.
    await until(() => held()?.includes('"text":"two"'), "the second turn on the location");
    await fetchedByB();
    assert.match(heldByB(), /"one"[^]*"two"/);
    assert.equal(execFileSync("git", ["--git-dir", url, "log", "-1", "--format=%s", "main"], { encoding: "utf8" }).trim(), words.commitMessage);
    const before = held();
    await quit();
    assert.equal(held(), before);
  } finally { pi.dispose(); }
});

test("Pi quitting pushes the turn whose push found another sync running, without waiting for the later try", async (t) => {
  const { agentDir, pi, say, held, quit } = await world();
  try {
    const release = await holdRunLock(agentDir);
    await say("first", "one");
    await release();
    assert.equal(held(), undefined);
    // The test holds the timers: the time Pi quitting waits does not run out while the push is slow.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await quit();
    assert.match(held() ?? "", /"one"/);
  } finally { pi.dispose(); }
});

/** The screen of a Pi: what the extension draws, its status lines, and the hint under the input box. */
function drawn() {
  try { initTheme(); } catch { /* already */ }
  const terminal = piScreen({ rows: 40, width: 110 });
  const shown = { status: undefined, hint: undefined };
  Object.assign(terminal.ui, {
    theme: { fg: (_color, text) => text },
    setStatus: (key, value) => { if (key === "sync-sessions") shown.status = value; },
    setWidget: (key, lines) => { if (key === "sync-continue") shown.hint = lines?.[0]; },
  });
  return { terminal, shown, text: () => terminal.shown().join(" ").replace(/\s+/g, " "), press: async (...keys) => { for (const key of keys) { terminal.press(key); await settled(); } } };
}
/** What Pi sends the model of its session. */
const said = (pi) => pi.sessionManager.buildSessionContext().messages.filter((one) => one.role !== "system").map((one) => (typeof one.content === "string" ? one.content : one.content[0].text));
/** Presses the key of /sync continue, as Pi's editor hands it to the extension. */
const key = (pi) => pi.extensionRunner.getShortcuts({}).get("ctrl+alt+c").handler(pi.extensionRunner.createContext());

test("B continues what A said: /sync continue fetches the sessions, lists them and opens the one chosen, with what was typed kept", async () => {
  const a = await world();
  try {
    await a.say("first", "one");
    await until(() => a.held()?.includes('"text":"one"'), "A's turn on the location");
    await a.quit();
  } finally { a.pi.dispose(); }
  const screen = drawn();
  const b = await startPi(a.b, a.project, { screen: screen.terminal.ui });
  const empty = b.sessionManager.getSessionId();
  try {
    screen.terminal.ui.setEditorText("and then");
    void key(b.pi);
    await until(() => screen.text().includes("first (new messages)"), () => `${screen.text()} ${b.failures}`);
    assert.match(screen.text(), /Continue a session/);
    await screen.press("\r");
    await until(() => b.sessionManager.getSessionId() !== empty, "the session open");
    assert.equal(b.sessionManager.getSessionId(), a.sessionManager.getSessionId());
    await until(() => screen.terminal.ui.getEditorText() === "and then", "what was typed");
    assert.deepEqual(readdirSync(join(a.b, "sessions", folderOf(a.project))).length, 1, "the empty session left no file");
    let sent;
    await b.say("second", (context) => { sent = JSON.stringify(context.messages); return "two"; });
    for (const line of ["first", "one", "second"]) assert.ok(sent.includes(line), line);
    await until(() => a.held()?.includes('"text":"two"'), "B's turn on the location");
    assert.deepEqual(b.failures, []);
    await b.quit();
  } finally { b.pi.dispose(); }
});

test("an earlier copy open on B: the hint names the session once A went on, its key opens it again where A stopped; both having gone on, each branch stays", async () => {
  const a = await world();
  await a.say("first", "one");
  await until(() => a.held()?.includes('"text":"one"'), "A's first turn on the location");
  await a.fetchedByB();
  await a.say("second", "two");
  await until(() => a.held()?.includes('"text":"two"'), "A's second turn on the location");
  const screen = drawn();
  const b = await startPi(a.b, a.project, { resume: true, screen: screen.terminal.ui });
  try {
    assert.deepEqual(said(b), ["first", "one"]);
    const file = b.sessionManager.getSessionFile();
    // The sync when Pi starts brings A's second turn into the file B has open.
    await until(() => screen.shown.hint?.includes("first"), () => `${JSON.stringify(screen.shown)} ${b.failures}`);
    await key(b.pi);
    await until(() => said(b).length === 4, "the session opened again");
    assert.deepEqual([said(b), b.sessionManager.getSessionFile()], [["first", "one", "second", "two"], file]);
    await until(() => screen.shown.hint === undefined, "no hint for the session that is open");
    assert.equal(screen.terminal.opened, 0, "no list: the hint named the session");

    // Pi at work is not taken away from its run.
    let go;
    const running = b.say("third on B", () => new Promise((done) => { go = () => done("three on B"); }));
    await until(() => b.pi.isStreaming, "B's run");
    await key(b.pi);
    await until(() => screen.terminal.ui.notices.includes(words.continue.working), () => screen.terminal.ui.notices.join("\n"));
    await until(() => go, "the model asked");
    go();
    await running;
    await until(() => a.held()?.includes('"text":"third on B"'), "B's turn on the location");

    // A, which has not fetched B's turn, goes on later than B: the hint again, and B's own turn stays in the other branch.
    process.env.PI_CODING_AGENT_DIR = a.agentDir;
    await a.say("third on A", "three on A");
    await until(() => a.held()?.includes('"text":"three on A"'), "A's third turn on the location");
    process.env.PI_CODING_AGENT_DIR = a.b;
    await b.pi.prompt("/sync now");
    await until(() => screen.shown.status === words.status.newerSession, () => `${JSON.stringify(screen.shown)} ${b.failures}`);
    // No hint names a session now: the key lists them.
    void key(b.pi);
    await until(() => screen.text().includes("first (this session) (new messages)"), () => screen.text());
    await screen.press("\r");
    await until(() => said(b).includes("third on A"), "the session where A stopped");
    assert.deepEqual(said(b), ["first", "one", "second", "two", "third on A", "three on A"]);
    assert.ok(b.sessionManager.getEntries().some((one) => one.type === "message" && JSON.stringify(one.message.content).includes("third on B")), "B's turn is still in the session");
    await until(() => screen.terminal.ui.notices.includes(words.continue.split), () => screen.terminal.ui.notices.join("\n"));
    assert.deepEqual(b.failures, []);
  } finally { b.pi.dispose(); a.pi.dispose(); }
});
