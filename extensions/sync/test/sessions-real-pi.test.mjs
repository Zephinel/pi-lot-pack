// A real Pi session pushes itself to a location, with Pi's scripted provider and a Git repository here: nothing goes
// over the network. Its own test file: the pusher serves the whole process (`push.ts`).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { until } from "../../../test/support/time.mjs";
import { updateConfig } from "../config.ts";
import { words } from "../copy.ts";
import { gitDriver } from "../drivers/git.ts";
import { fetchSessions } from "../service.ts";
import { syncSessions } from "../session-run.ts";
import { folderOf } from "../sessions.ts";
import { installSessions } from "../staging.ts";
import { holdRunLock } from "./lock.mjs";

const SYNC = new URL("../index.ts", import.meta.url).pathname;

/**
 * Pi in `project` on a computer whose agent folder is `agentDir`, as a new Pi process: a new session, or with `resume`
 * the one `pi -c` takes.
 */
async function startPi(agentDir, project, { resume = false } = {}) {
  delete globalThis[Symbol.for("pi-lot-pack.sync.session-pusher.v2")];
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const faux = fauxProvider({ provider: "plp-sync", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.create(project, agentDir);
  const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [SYNC] });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  // In Pi's own sessions folder, as `pi` keeps them.
  const sessionManager = resume ? SessionManager.continueRecent(project) : SessionManager.create(project);
  const { session: pi } = await createAgentSession({ cwd: project, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager });
  await pi.bindExtensions({ mode: "print", onError: () => undefined });
  return {
    pi, faux, sessionManager,
    /** Says `words`; the model answers `answer`, or what `answer` gives for what it was sent. */
    say: async (words, answer) => { faux.setResponses([typeof answer === "function" ? (context) => fauxAssistantMessage(answer(context)) : fauxAssistantMessage(answer)]); await pi.prompt(words); },
    quit: () => pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }),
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
    /** What B gets of the location. */
    fetchedByB: () => syncSessions({ choice: true, agentDir: b, targetId: "home", backend: gitDriver.create(options, { folder: join(b, "work") }), message: "sessions" }),
  };
}

test("a real Pi whose turns all found another sync running pushes them once it ends, with no turn after; Pi quitting pushes nothing more", async () => {
  const { agentDir, url, pi, say, held, quit, fetchedByB } = await world();
  try {
    const release = await holdRunLock(agentDir);
    await say("first", "one");
    await say("second", "two");
    assert.equal(held(), undefined, "both runs found the lock held");
    await release();
    // No Pi event from here on: the later try pushes.
    await until(() => held()?.includes("two"), "the second turn on the location");
    const [got] = (await fetchedByB()).fetched;
    assert.match(got.text, /"one"/);
    assert.match(got.text, /"two"/);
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

test("B continues what A said in a real Pi: the fetch and the install before Pi starts, then the session `pi -c` takes", async () => {
  const a = await world();
  try {
    await a.say("first", "one");
    await a.say("second", "two");
    await until(() => a.held()?.includes("two"), "A's second turn on the location");
    await a.quit();
  } finally { a.pi.dispose(); }
  // On B, before Pi starts.
  process.env.PI_CODING_AGENT_DIR = a.b;
  const batch = await fetchSessions(a.b, [folderOf(a.project)], { message: words.commitMessage });
  assert.deepEqual((await installSessions(a.b, batch)).installed.length, 1);
  const b = await startPi(a.b, a.project, { resume: true });
  try {
    assert.equal(b.sessionManager.getSessionId(), a.sessionManager.getSessionId());
    let sent;
    await b.say("third", (context) => { sent = JSON.stringify(context.messages); return "three"; });
    for (const said of ["first", "one", "second", "two", "third"]) assert.ok(sent.includes(said), said);
    await until(() => a.held()?.includes("three"), "B's turn on the location");
    await b.quit();
  } finally { b.pi.dispose(); }
});
