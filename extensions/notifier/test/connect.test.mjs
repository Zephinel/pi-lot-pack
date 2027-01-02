// Connecting extensions: which a session loaded, by the name their adapter has, what an agent is asked, and the state
// kept for this computer.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporarySync } from "../../../test/support/temporary.mjs";

const home = temporarySync("notifier-connect-");
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "agent");
const { adapterName, agentPrompt, editLocal, loadedExtensions, localPath, OWN_FILE, piLine, readLocal, SKILL_FILE, typedExtension } = await import("../connect.ts");

const npm = "/h/.pi/agent/npm/node_modules";
const pack = "/h/.pi/agent/git/host/user/pi-lot-pack";
/** A command or tool as Pi lists it, from the shapes Pi 1.8.0 gives (`SourceInfo`): a package's, by default. */
const from = (path, source, baseDir, kind = "extension", origin = "package") => ({ source: kind, sourceInfo: { path, source, scope: "user", origin, baseDir } });

/** The loaded extensions without their entry files, by name: they come in the order Pi loaded them. */
const named = (...listed) => loadedExtensions(...listed).map(({ entry, ...rest }) => rest).sort((a, b) => a.name.localeCompare(b.name));

test("a package with one extension is named after the package; one with several, each after its folder", () => {
  const commands = [
    from(`${npm}/pi-subagents/bundle/index.js`, "npm:pi-subagents", `${npm}/pi-subagents`),
    from(`${npm}/pi-subagents/bundle/index.js`, "npm:pi-subagents", `${npm}/pi-subagents`),
    from(`${npm}/@juicesharp/rpiv-todo/index.ts`, "npm:@juicesharp/rpiv-todo", `${npm}/@juicesharp/rpiv-todo`),
    from(`${pack}/extensions/permissions/index.ts`, "git:git@host:user/pi-lot-pack.git", pack),
    from(`${pack}/extensions/super-footer/index.ts`, "git:git@host:user/pi-lot-pack.git", pack),
    // The notifier itself, as Pi lists it from this package: its own entry file.
    from(OWN_FILE, "git:git@host:user/pi-lot-pack.git", pack),
    // Not extensions: skills, prompts and Pi's own.
    from(`${npm}/nowledge/skills/bridge/SKILL.md`, "npm:nowledge", `${npm}/nowledge`, "skill"),
    from(`${npm}/goal/prompts/create-goal.md`, "npm:goal", `${npm}/goal`, "prompt"),
    from("builtin:mcp", "builtin", ""),
  ];
  const tools = [
    { sourceInfo: { path: `${npm}/@juicesharp/rpiv-ask-user-question/index.ts`, source: "npm:@juicesharp/rpiv-ask-user-question", baseDir: `${npm}/@juicesharp/rpiv-ask-user-question` } },
    { sourceInfo: { path: "builtin:read", source: "builtin", baseDir: "" } },
    { sourceInfo: { path: "/h/.pi/agent/extensions/My_Tool.ts", source: "auto", origin: "top-level", baseDir: "/h/.pi/agent" } },
  ];
  assert.equal(loadedExtensions(commands, tools).find(({ name }) => name === "pi-subagents").entry, `${npm}/pi-subagents/bundle/index.js`);
  assert.deepEqual(named(commands, tools), [
    { name: "my-tool", code: "/h/.pi/agent/extensions/My_Tool.ts" },
    { name: "permissions", code: `${pack}/extensions/permissions` },
    { name: "pi-subagents", code: `${npm}/pi-subagents` },
    { name: "rpiv-ask-user-question", code: `${npm}/@juicesharp/rpiv-ask-user-question` },
    { name: "rpiv-todo", code: `${npm}/@juicesharp/rpiv-todo` },
    { name: "super-footer", code: `${pack}/extensions/super-footer` },
  ]);
  assert.deepEqual(named([], []), []);
  // Not from a package: an extension the settings list (local), one given with -e (cli), or a path, each named after
  // its own file. Only a package's source is a package's name.
  assert.deepEqual(named([
    from("/h/tools/watcher.ts", "local", "/h", "extension", "top-level"),
    from("/tmp/try/index.ts", "cli", "", "extension", "top-level"),
    from("/h/x/my-tool.ts", "./my-tool.ts", "/h/x", "extension", "top-level"),
  ], []), [
    { name: "my-tool", code: "/h/x/my-tool.ts" },
    { name: "try", code: "/tmp/try" },
    { name: "watcher", code: "/h/tools/watcher.ts" },
  ]);
  // The notifier alone, from its own package, is itself: left out by its file, whatever the package is called. A
  // version in the source is not part of the name.
  assert.deepEqual(named([
    from(OWN_FILE, "npm:pi-lot-pack-notifier@0.1.1", "/npm/pi-lot-pack-notifier"),
    from(`${npm}/pi-todo/index.ts`, "npm:pi-todo@2.0.0", `${npm}/pi-todo`),
    from(`${npm}/@s/pi-x/index.ts`, "npm:@s/pi-x@1.0.0", `${npm}/@s/pi-x`),
    from("/g/repo/index.ts", "git:github.com/u/repo.git@v1", "/g/repo"),
  ], []), [
    { name: "pi-todo", code: `${npm}/pi-todo` },
    { name: "pi-x", code: `${npm}/@s/pi-x` },
    { name: "repo", code: "/g/repo" },
  ]);
  assert.deepEqual(named([{ source: "extension" }, { source: "extension", sourceInfo: {} }], [{}]), []);
});

test("a name an adapter can have: lowercase words with one - between them, at most 32 characters", () => {
  assert.equal(adapterName("Pi_Web.Access"), "pi-web-access");
  assert.equal(adapterName("--x--"), "x");
  assert.equal(adapterName("a".repeat(31) + "-bc"), "a".repeat(31));
  assert.equal(adapterName("___"), undefined);
  assert.equal(adapterName(""), undefined);
});

test("Pi is given the skill and the request; another agent, the skill's file and the request", () => {
  const folder = "/h/agent/pi-lot-pack/notifier-adapters";
  const todo = { name: "rpiv-todo", code: `${npm}/@juicesharp/rpiv-todo` };
  assert.equal(piLine(todo, folder), `/skill:notifier Connect the extension rpiv-todo. Its code is in ${npm}/@juicesharp/rpiv-todo. Save the adapter as ${folder}/rpiv-todo.json.`);
  assert.equal(agentPrompt(todo, folder), `Read ${SKILL_FILE} and follow it. Connect the extension rpiv-todo. Its code is in ${npm}/@juicesharp/rpiv-todo. Save the adapter as ${folder}/rpiv-todo.json.`);
  assert.equal(piLine({ name: "todo" }, folder), `/skill:notifier Connect the extension todo. Save the adapter as ${folder}/todo.json.`);
  assert.ok(readFileSync(SKILL_FILE, "utf8").includes("name: notifier"), "the skill's file is there");
});

test("an extension typed by hand: a name, a package, or the path of its folder or file, typed, quoted or dragged", () => {
  const folder = join(home, "my ext");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "index.ts"), "");
  assert.deepEqual(typedExtension("pi-todo"), { name: "pi-todo" });
  assert.deepEqual(typedExtension(" npm:@scope/Pi-Todo@1.2.0 "), { name: "pi-todo" });
  assert.deepEqual(typedExtension(folder.replaceAll(" ", "\\ ")), { name: "my-ext", code: folder }, "dragged: spaces escaped");
  assert.deepEqual(typedExtension(`'${folder}'`), { name: "my-ext", code: folder }, "quoted");
  assert.deepEqual(typedExtension(join(folder, "index.ts")), { name: "my-ext", code: join(folder, "index.ts") });
  assert.deepEqual(typedExtension("~/my ext"), { name: "my-ext", code: folder });
  assert.equal(typedExtension(join(home, "missing")), "no-path");
  assert.equal(typedExtension("   "), undefined);
  assert.equal(typedExtension("???"), "bad-name");
});

test("this computer's state: a new computer has none, a change keeps what another window saved, a bad file is a new computer", () => {
  rmSync(localPath(), { force: true });
  assert.deepEqual(readLocal(), { checked: false, terminalsAsked: [], notNeeded: [], sameAs: {}, announced: [], soundExplained: false });
  editLocal((local) => { local.notNeeded.push("pi-todo"); });
  // Another window saves in between: its change stays.
  const other = JSON.parse(readFileSync(localPath(), "utf8"));
  writeFileSync(localPath(), JSON.stringify({ ...other, checked: true }));
  editLocal((local) => { local.announced.push("todo"); });
  assert.deepEqual(readLocal(), { checked: true, terminalsAsked: [], notNeeded: ["pi-todo"], sameAs: {}, announced: ["todo"], soundExplained: false });
  writeFileSync(localPath(), JSON.stringify({ checked: "yes", notNeeded: ["ok", "Not OK", 3], sameAs: { "pi-todo": "todo", "Bad Name": "x", y: 3 } }));
  assert.deepEqual(readLocal(), { checked: false, terminalsAsked: [], notNeeded: ["ok"], sameAs: { "pi-todo": "todo" }, announced: [], soundExplained: false });
  writeFileSync(localPath(), "{");
  assert.deepEqual(readLocal(), { checked: false, terminalsAsked: [], notNeeded: [], sameAs: {}, announced: [], soundExplained: false });
  rmSync(localPath(), { force: true });
});
