/**
 * Pi's grep never shows a secret file of the folder it searches (a hard gate). A real Pi session
 * with Pi's scripted provider, its real grep and this extension, nothing over the network; and Pi's grep of each version
 * on this machine, given the glob the extension makes.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createAgentSession, createGrepToolDefinition, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, VERSION } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

import { environmentFor, rootedAtSearch } from "../../extensions/permissions/environment.ts";
import { DEFAULT_SECRET_EXCEPTIONS, DEFAULT_SECRETS, searchPlan } from "../../src/permissions/evaluate/index.ts";
import { mergeSettings, readSettings, writeSettings } from "./support/settings.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { text } from "../../extensions/permissions/copy.ts";
import { temporarySync } from "../support/temporary.mjs";

const ENTRY = new URL("../../extensions/permissions/index.ts", import.meta.url).pathname;
const SECRETS = ["SENTINEL_ENV", "SENTINEL_LOCAL", "SENTINEL_SUB", "SENTINEL_UPPER", "SENTINEL_KEY"];

/** A home with a key, and a project in it with secret files that .gitignore leaves out and ones it does not. */
function world() {
  const root = realpathSync(temporarySync("plp-search-"));
  const home = join(root, "home");
  const project = join(home, "project");
  for (const folder of [join(home, ".ssh"), join(project, ".git"), join(project, "sub"), join(project, "upper"), join(project, "dist")]) mkdirSync(folder, { recursive: true });
  for (const [file, text] of [
    [join(home, ".ssh", "id_rsa"), "SENTINEL_KEY"], [join(project, ".env"), "SENTINEL_ENV"], [join(project, ".env.local"), "SENTINEL_LOCAL"],
    [join(project, "sub", ".env"), "SENTINEL_SUB"], [join(project, "upper", ".ENV"), "SENTINEL_UPPER"], [join(project, ".env.example"), "SENTINEL_EXAMPLE"],
    [join(project, "a.ts"), "SENTINEL_CODE"], [join(project, "dist", "b.js"), "SENTINEL_DIST"], [join(project, ".gitignore"), ".env.local\n"],
  ]) writeFileSync(file, `${text}\n`);
  return { root, home, project };
}

async function session(place) {
  const agentDir = join(place.root, "agent");
  writeSettings(join(agentDir, "pi-lot-pack"), { level: "balanced", rules: { directories: [{ path: place.project, access: "read-and-change" }, { path: place.home, access: "read-only" }] } });
  const before = { dir: process.env.PI_CODING_AGENT_DIR, home: process.env.HOME };
  process.env.PI_CODING_AGENT_DIR = agentDir;
  // `~` is this home, for Pi's grep and for the extension.
  process.env.HOME = place.home;
  const faux = fauxProvider({ provider: "plp-search", models: [{ id: "scripted" }], tokensPerSecond: 100000 });
  const credentials = { read: async () => undefined, list: async () => [], modify: async (_id, change) => change(undefined), delete: async () => {} };
  const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.create(place.project, agentDir);
  const resourceLoader = new DefaultResourceLoader({ cwd: place.project, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [ENTRY] });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  const sessionManager = SessionManager.create(place.project, join(place.root, "sessions"));
  const { session: pi } = await createAgentSession({ cwd: place.project, agentDir, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager, sessionManager, tools: ["read", "bash", "edit", "write", "grep", "find", "ls"] });
  await pi.bindExtensions({ mode: "print", onError: () => undefined });
  return {
    /** Runs one grep call of the model's; resolves to what the tool returned and the call as the session keeps it. */
    async grep(input) {
      let result;
      faux.setResponses([
        () => fauxAssistantMessage([fauxToolCall("grep", input)], { stopReason: "toolUse" }),
        (context) => { result = context.messages.at(-1); return fauxAssistantMessage("done"); },
      ]);
      await pi.prompt("search");
      const call = sessionManager.getBranch().flatMap((entry) => (entry.message?.role === "assistant" ? entry.message.content : [])).filter((part) => part.type === "toolCall").at(-1);
      return { text: result.content.map((part) => part.text ?? "").join("\n"), error: result.isError === true, call };
    },
    async end() {
      await pi.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      pi.dispose();
      for (const [key, name] of [["dir", "PI_CODING_AGENT_DIR"], ["home", "HOME"]]) { if (before[key] === undefined) delete process.env[name]; else process.env[name] = before[key]; }
    },
  };
}

/**
 * Pi's grep of each version on this machine: the one this repository depends on, and the installed one if it is there.
 * Found before any test runs, as a test changes HOME.
 */
const versions = [{ version: VERSION, grep: createGrepToolDefinition }];
try {
  // The Pi installed for the user, only read: HOME is a folder of the test process, so it is found by the user's
  // account; inside the try, as an account the system has no entry for has no home folder to read.
  const INSTALL = join(userInfo().homedir, ".pi", "agent", "install");
  const current = readFileSync(join(INSTALL, "current-version"), "utf8").trim();
  const entry = join(INSTALL, "releases", current, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js");
  if (current !== VERSION && existsSync(entry)) versions.push({ version: current, grep: (await import(entry)).createGrepToolDefinition });
} catch { /* no installed Pi */ }

const noSecret = (text) => { for (const secret of SECRETS) assert.doesNotMatch(text, new RegExp(secret), `${secret} shown:\n${text}`); };

test(`real Pi ${VERSION}: grep leaves the secret files out, refuses a glob that picks one, and finds the exceptions`, async () => {
  const place = world();
  const pi = await session(place);
  try {
    const plain = await pi.grep({ pattern: "SENTINEL" });
    noSecret(plain.text);
    assert.match(plain.text, /SENTINEL_CODE/);
    assert.match(plain.text, /SENTINEL_EXAMPLE/, ".env.example is still searched");
    assert.equal(plain.call.arguments.glob, undefined, "the session keeps the call as the model wrote it");

    const home = await pi.grep({ pattern: "SENTINEL", path: "~" });
    noSecret(home.text);
    assert.match(home.text, /SENTINEL_CODE/);

    const leaving = await pi.grep({ pattern: "SENTINEL", glob: "!dist/**" });
    noSecret(leaving.text);
    // Pi before 1.5.1 matches a glob against the path below its own folder, so there `dist/**` leaves nothing out here.
    assert.equal(/SENTINEL_DIST/.test(leaving.text), !rootedAtSearch(VERSION), "the model's own glob leaves out what it left out before");
    assert.match(leaving.text, /SENTINEL_CODE/);

    const every = await pi.grep({ pattern: "SENTINEL", glob: "*" });
    assert.equal(every.error, true);
    noSecret(every.text);
    assert.match(every.text, /glob/);

    const byName = await pi.grep({ pattern: "SENTINEL", path: ".env.example" });
    assert.match(byName.text, /SENTINEL_EXAMPLE/);
  } finally {
    await pi.end();
    // The folder goes when the process ends (`temporarySync`): a session just closed may still be writing a line of its log.
  }
});

for (const { version, grep } of versions) {
  test(`Pi ${version}'s grep with the glob the extension makes shows no secret`, async () => {
    const place = world();
    try {
      for (const [root, given] of [[place.project, undefined], [place.home, undefined], [place.project, "!dist/**"], [place.project, "!*.js"]]) {
        const env = environmentFor(place.project, place.home, [], version, 0);
        const rules = { level: "balanced", directories: [], secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: [], commands: [], tools: [] };
        const plan = searchPlan(root, given, rules, env);
        assert.equal(plan.kind, "hide", `${root} ${given}`);
        const result = await grep(root).execute("id", { pattern: "SENTINEL", glob: plan.glob }, undefined, undefined, { cwd: root });
        const text = result.content.map((part) => part.text).join("\n");
        noSecret(text);
        assert.match(text, /SENTINEL_EXAMPLE/);
        // The model's own glob leaves out what it left out alone.
        const alone = given && await grep(root).execute("id", { pattern: "SENTINEL", glob: given }, undefined, undefined, { cwd: root });
        if (alone) assert.equal(/SENTINEL_DIST/.test(text), /SENTINEL_DIST/.test(alone.content.map((part) => part.text).join("\n")), `${version} ${given}`);
      }
      // A glob that picks every file picks .env too, as this Pi's ripgrep lists it: refused, not rewritten.
      const env = environmentFor(place.project, place.home, [], version, 0);
      const rules = { level: "balanced", directories: [], secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: [], commands: [], tools: [] };
      const picked = searchPlan(place.project, "*", rules, env);
      assert.equal(picked.kind, "picked", `${version}: glob *`);
      assert.equal(picked.protection, "secret");
      assert.ok([".env", ".env.local", "sub/.env", "upper/.ENV"].map((name) => join(place.project, name)).includes(picked.file), picked.file);
      assert.equal(searchPlan(place.project, "./*.ts", rules, env).kind, "plain", `${version}: ./*.ts`);
    } finally { rmSync(place.root, { recursive: true, force: true }); }
  });
}

// What happens when the call goes on.
const SENTINEL = "SENTINEL";
const outsideWithSecret = (box) => { writeFileSync(join(box.outside, ".env"), "SENTINEL_ENV\n"); writeFileSync(join(box.outside, "c.txt"), "SENTINEL_CODE\n"); };
const ranText = async (cwd, input) => (await createGrepToolDefinition(cwd).execute("id", input, undefined, undefined, { cwd })).content.map((part) => part.text).join("\n");

test("a folder outside the user's folders that holds .env: approved after more than 2 s, the search goes on without .env; glob * there is refused before any question", async (t) => {
  const box = await machine();
  await trusting(box);
  outsideWithSecret(box);
  // The date is the test's: the answer comes 2.1 seconds later by it, with no time waited for.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const pi = await startPi(box, { answer: async (_title, options) => { t.mock.timers.tick(2100); return options.find((option) => option.startsWith("Allow once")); } });
  const input = { pattern: SENTINEL, path: box.outside };
  assert.equal(await pi.call("grep", input), undefined);
  assert.equal(pi.ui.selects.length, 1, "asked about the folder");
  const text = await ranText(box.project, input);
  noSecret(text);
  assert.match(text, /SENTINEL_CODE/);
  const star = await pi.call("grep", { pattern: SENTINEL, path: box.outside, glob: "*" });
  assert.equal(star?.block, true);
  assert.match(star.reason, /glob/);
  assert.equal(pi.ui.selects.length, 1, "refused, not asked");
});

test("judged with the secret left out, but what the search reads cannot be listed when it goes on: blocked, never run as written", async () => {
  const box = await machine();
  await trusting(box);
  let listings = 0;
  const base = environmentFor(box.project, box.home, [box.temporary], undefined, 0);
  const environment = (cwd) => {
    const env = environmentFor(cwd, box.home, [box.temporary], undefined, 0);
    return { ...env, search: { leavingOut: base.search.leavingOut, files: (root, glob) => (++listings <= 2 ? env.search.files(root, glob) : undefined) } };
  };
  const pi = await startPi(box, { environment });
  const input = { pattern: SENTINEL };
  const result = await pi.call("grep", input);
  assert.equal(listings > 2, true, "listed when judged, and again when it went on");
  assert.deepEqual(result, { block: true, reason: text.entry.cannotJudge });
});

test("a search whose files cannot be listed, which the user allowed: it runs as written", async () => {
  const box = await machine();
  await trusting(box);
  const environment = (cwd) => ({ ...environmentFor(cwd, box.home, [box.temporary], undefined, 0), search: { files: () => undefined, leavingOut: () => [] } });
  const pi = await startPi(box, { environment, answer: (_title, options) => options.find((option) => option.startsWith("Allow once")) });
  const input = { pattern: SENTINEL };
  assert.equal(await pi.call("grep", input), undefined);
  assert.equal(pi.ui.selects.length, 1);
  assert.equal(input.glob, undefined);
});

test("You Shall Pass: a file the user's own patterns protect is left out of a search, as read refuses it; the built-in ones are not", async () => {
  const box = await machine();
  await trusting(box, "pass");
  mergeSettings(box.runtimeDir, { rules: { ...readSettings(box.runtimeDir).rules, secrets: ["**/*.secret"] } });
  writeFileSync(join(box.project, "notes.secret"), "SENTINEL_OWN\n");
  const pi = await startPi(box);
  assert.equal(pi.permissions.rules.current().rules.level, "pass");
  assert.equal((await pi.call("read", { path: "notes.secret" }))?.block, true, "read refuses it");
  const input = { pattern: SENTINEL };
  assert.equal(await pi.call("grep", input), undefined);
  const shown = await ranText(box.project, input);
  assert.doesNotMatch(shown, /SENTINEL_OWN/);
  assert.doesNotMatch(input.glob ?? "", /\.env/, "the built-in protections do not apply in this mode");
  assert.equal((await pi.call("grep", { pattern: SENTINEL, glob: "*.secret" }))?.block, true);
});
