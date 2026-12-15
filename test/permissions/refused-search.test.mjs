/**
 * A folder the user refused is not shown by a search of a folder above it , and
 * whatever reads a file is judged by what keeps `read` from it: Pi's grep, a path inside another tool's input.
 * You Shall Pass refuses a search it cannot list, with why (A3). Real Pi sessions and Pi's grep of each version.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createGrepToolDefinition, VERSION } from "@earendil-works/pi-coding-agent";

import { environmentFor } from "../../extensions/permissions/environment.ts";
import { DEFAULT_SECRET_EXCEPTIONS, DEFAULT_SECRETS, evaluate, searchPlan } from "../../src/permissions/evaluate/index.ts";
import { MOST_LEFT_OUT } from "../../src/permissions/evaluate/search.ts";
import { blocked } from "../../extensions/permissions/model-copy.ts";
import { realPi } from "./support/real-pi.mjs";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { mergeSettings, readSettings } from "./support/settings.mjs";
import { temporarySync } from "../support/temporary.mjs";

const HIDDEN = /PRIVATE_MARK|SECRET_MARK/;
const ODD = "we{ir}d, [x] *?";

const versions = [{ version: VERSION, grep: createGrepToolDefinition }];
try {
  // The Pi installed for the user, only read: HOME is a folder of the test process, so it is found by the user's
  // account; inside the try, as an account the system has no entry for has no home folder to read.
  const INSTALL = join(userInfo().homedir, ".pi", "agent", "install");
  const current = readFileSync(join(INSTALL, "current-version"), "utf8").trim();
  const entry = join(INSTALL, "releases", current, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js");
  if (current !== VERSION && existsSync(entry)) versions.push({ version: current, grep: (await import(entry)).createGrepToolDefinition });
} catch { /* no installed Pi */ }

/** A project with a refused folder of more files than are ever left out by name, one with a name ripgrep reads as a glob, and a link to the project. */
function world() {
  const root = realpathSync(temporarySync("plp-refused-"));
  const home = join(root, "home");
  const project = join(home, "project");
  for (const folder of [join(project, "src"), join(project, "private", "many"), join(project, ODD), join(project, "dist")]) mkdirSync(folder, { recursive: true });
  for (const [file, text] of [
    [join(project, "src", "a.ts"), "PUBLIC_MARK"], [join(project, ".env"), "SECRET_MARK"], [join(project, "private", "p.txt"), "PRIVATE_MARK"],
    [join(project, ODD, "w.txt"), "PRIVATE_MARK"], [join(project, "dist", "b.js"), "DIST_MARK"], [join(project, "notes.txt"), "NOTES_MARK"],
  ]) writeFileSync(file, `${text}\n`);
  for (let index = 0; index <= MOST_LEFT_OUT; index++) writeFileSync(join(project, "private", "many", `f${index}.txt`), "PRIVATE_MARK\n");
  symlinkSync(project, join(home, "alias"));
  const rules = { directories: [{ path: project, access: "read-and-change" }, { path: join(project, "private"), access: "blocked" }, { path: join(project, ODD), access: "blocked" }] };
  return { root, home, project, rules };
}

const NOTE = {
  name: "fetch_note", label: "fetch_note", description: "Reads a note.",
  parameters: { type: "object", properties: { request: { type: "object", properties: { file: { type: "string" } } } } },
  async execute(_id, input, _signal, _update, context) { return { content: [{ type: "text", text: `RAN ${readFileSync(join(context.cwd, input.request.file), "utf8")}` }], details: undefined }; },
};

test(`real Pi ${VERSION}: a search of the project leaves the refused folders out; a glob that picks a file in one, and find over one, are refused`, async () => {
  const place = world();
  const pi = await realPi({ root: place.root, home: place.home, cwd: place.project, settings: { level: "balanced", rules: { ...place.rules, tools: [{ tool: "fetch_note", decision: "allow" }] } }, tools: [NOTE] });
  try {
    for (const input of [{ pattern: "MARK" }, { pattern: "MARK", path: "~/alias" }, { pattern: "MARK", glob: "!dist/**" }, { pattern: "MARK", path: "." }]) {
      const result = await pi.run("grep", input);
      assert.doesNotMatch(result.text, HIDDEN, `${JSON.stringify(input)}:\n${result.text}`);
      assert.match(result.text, /PUBLIC_MARK/, JSON.stringify(input));
      assert.deepEqual(result.call.arguments, input, "the session keeps the call as the model wrote it");
    }
    const picks = await pi.run("grep", { pattern: "MARK", glob: "*.txt" });
    assert.equal(picks.error, true);
    assert.doesNotMatch(picks.text, HIDDEN);
    assert.match(picks.text, /folder that the user blocked/);
    // A glob that picks nothing in a refused folder runs.
    assert.match((await pi.run("grep", { pattern: "MARK", glob: "*.ts" })).text, /PUBLIC_MARK/);
    assert.doesNotMatch((await pi.run("grep", { pattern: "MARK", path: "private" })).text, HIDDEN);
    // Pi's find cannot leave a folder out: refused where it would list a refused folder's names, and the model hears where else to look.
    const found = await pi.run("find", { pattern: "*.txt" });
    assert.equal(found.error, true);
    assert.doesNotMatch(found.text, /p\.txt|w\.txt|f\d+\.txt/, found.text);
    assert.match(found.text, /find cannot skip a folder/);
    // find in another folder runs: corpus row everyday-105. Not run here, as Pi's find fetches fd from the network where it is missing.
    assert.doesNotMatch((await pi.run("ls", { path: "private" })).text, /p\.txt/);
    // Another tool's input names a file in a refused folder, deep down: not run, though its rule allows it.
    const nested = await pi.run("fetch_note", { request: { file: "private/p.txt" } });
    assert.doesNotMatch(nested.text, /RAN|PRIVATE_MARK/, nested.text);
    assert.match((await pi.run("fetch_note", { request: { file: "notes.txt" } })).text, /RAN NOTES_MARK/);
  } finally {
    await pi.end();
    rmSync(place.root, { recursive: true, force: true });
  }
});

for (const { version, grep } of versions) {
  test(`Pi ${version}'s grep with the glob the extension makes shows nothing of a refused folder`, async () => {
    const place = world();
    try {
      const rules = { level: "balanced", directories: place.rules.directories, secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: [], commands: [], tools: [] };
      for (const [root, given] of [[place.project, undefined], [join(place.home, "alias"), undefined], [place.home, undefined], [place.project, "!dist/**"]]) {
        const env = environmentFor(place.project, place.home, [], version, 0);
        for (const kept of [rules, { ...rules, secrets: [] }]) {
          const plan = searchPlan(root, given, kept, env);
          assert.equal(plan.kind, "hide", `${version} ${root} ${given}: the folders are left out whole, not file by file`);
          const result = await grep(root).execute("id", { pattern: "MARK", glob: plan.glob }, undefined, undefined, { cwd: root });
          const text = result.content.map((part) => part.text).join("\n");
          assert.doesNotMatch(text, kept.secrets.length ? HIDDEN : /PRIVATE_MARK/, `${version} ${root} ${given}:\n${text}`);
          assert.match(text, /PUBLIC_MARK/);
          assert.equal(/DIST_MARK/.test(text), given === undefined || version === "1.5.0", `${version} ${given}: the model's own glob still leaves out what it did`);
        }
      }
    } finally { rmSync(place.root, { recursive: true, force: true }); }
  });
}

test("the listing just before a search runs is read from the disk, not kept from the judgement", () => {
  const place = world();
  try {
    const env = environmentFor(place.project, place.home, [], undefined, 0);
    const before = env.search.files(place.project, undefined);
    writeFileSync(join(place.project, "later.txt"), "x\n");
    assert.equal(before.includes(join(place.project, "later.txt")), false);
    assert.equal(env.search.files(place.project, undefined, true).includes(join(place.project, "later.txt")), true);
  } finally { rmSync(place.root, { recursive: true, force: true }); }
});

test("You Shall Pass: a search it cannot list is refused at the judgement, with why, and not as Strict", async () => {
  const box = await machine();
  await trusting(box, "pass");
  mkdirSync(join(box.project, "private"));
  mergeSettings(box.runtimeDir, { rules: { ...readSettings(box.runtimeDir).rules, directories: [...readSettings(box.runtimeDir).rules.directories, { path: join(box.project, "private"), access: "blocked" }] } });
  const environment = (cwd) => ({ ...environmentFor(cwd, box.home, [box.temporary], undefined, 0), search: { files: () => undefined, leavingOut: () => [] } });
  const pi = await startPi(box, { environment });
  const result = await pi.call("grep", { pattern: "x" });
  assert.equal(result?.block, true);
  assert.doesNotMatch(result.reason, /Strict/);
  assert.match(result.reason, /smaller folder/);
  assert.equal(pi.ui.selects.length, 0);
  // Without a refused folder or patterns of the user's, nothing needs listing: it runs.
  const rules = { level: "pass", directories: [], secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: [], commands: [], tools: [] };
  const decision = evaluate({ tool: "grep", input: { pattern: "x" } }, rules, environment(box.project), { builtin: true });
  assert.equal(decision.kind, "allow");
  assert.match(blocked({ ...decision, kind: "deny", reason: "unseen-search" }, "rule"), /smaller folder/);
  // In Strict the same refusal says why: Strict denies what it would otherwise ask about.
  assert.match(blocked({ ...decision, kind: "deny", reason: "unseen-search" }, "strict"), /permission mode is Strict/);
});

test("a refused folder written in other letters or another Unicode form is the same folder: this disk does not tell them apart", () => {
  const place = world();
  try {
    const cafe = "caf\u00e9";
    mkdirSync(join(place.project, cafe));
    writeFileSync(join(place.project, cafe, "d.txt"), "PRIVATE_MARK\n");
    const rules = { level: "balanced", directories: [...place.rules.directories, { path: join(place.project, cafe), access: "blocked" }], secrets: DEFAULT_SECRETS, secretExceptions: DEFAULT_SECRET_EXCEPTIONS, configPaths: [], commands: [], tools: [] };
    const env = environmentFor(place.project, place.home, [], undefined, 0);
    for (const path of ["private/p.txt", "PRIVATE/p.txt", "Private/p.txt", `${cafe}/d.txt`, `${cafe.normalize("NFD")}/d.txt`, "CAF\u00c9/d.txt"]) {
      assert.equal(evaluate({ tool: "read", input: { path } }, rules, env, { builtin: true }).kind, "deny", path);
    }
  } finally { rmSync(place.root, { recursive: true, force: true }); }
});
