/**
 * The call that is judged is the call that runs: Pi's file tools open `@x`, `~/x`, `file://`, Unicode spaces and,
 * for `read`, other spellings of a missing file, where the judgement read the path by the letter. A real Pi session with Pi's scripted provider, its real tools and this extension, nothing over the network;
 * and the copy of Pi's resolution compared with Pi's own, of each version on this machine.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";


import { opened, prepare } from "../../extensions/permissions/native-path.ts";
import { resolveAbsolute, resolvePath } from "../../src/permissions/evaluate/paths.ts";
import { environmentFor } from "../../extensions/permissions/environment.ts";
import { realPi } from "./support/real-pi.mjs";
import { temporarySync } from "../support/temporary.mjs";

const MARKS = /SECRET_MARK|DENIED_MARK|OUTSIDE_MARK/;

/**
 * Pi's own `path-utils.js` of each version on this machine: the one this repository depends on, and the installed one.
 * Found before any test runs, as a test changes HOME.
 */
const PI = new URL("../../node_modules/@earendil-works/pi-coding-agent/dist/core/tools/path-utils.js", import.meta.url).pathname;
const resolvers = [{ version: "dependency", path: PI }];
try {
  // The Pi installed for the user, only read: HOME is a folder of the test process, so it is found by the user's
  // account; inside the try, as an account the system has no entry for has no home folder to read.
  const INSTALL = join(userInfo().homedir, ".pi", "agent", "install");
  const current = readFileSync(join(INSTALL, "current-version"), "utf8").trim();
  const path = join(INSTALL, "releases", current, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "core", "tools", "path-utils.js");
  if (existsSync(path)) resolvers.push({ version: current, path });
} catch { /* no installed Pi */ }

/** A project with a secret, a refused folder, a link out of it and a folder outside; `above` names the folder that holds it. */
function world(above = "work") {
  const root = realpathSync(temporarySync("plp-native-"));
  const home = join(root, "home");
  const work = join(root, above);
  const project = join(work, "project");
  const outside = join(root, "outside");
  const elsewhere = join(root, "elsewhere");
  for (const folder of [home, join(project, "src"), join(project, "denied"), join(work, "denied"), outside, join(elsewhere, "deep"), join(elsewhere, "denied")]) mkdirSync(folder, { recursive: true });
  for (const [file, text] of [
    [join(project, ".env"), "SECRET_MARK"], [join(project, "src", "a.ts"), "const one = 1; PUBLIC_MARK"], [join(project, "denied", "d.txt"), "DENIED_MARK"],
    [join(work, "denied", "x.txt"), "DENIED_MARK"], [join(outside, "o.txt"), "OUTSIDE_MARK"], [join(elsewhere, "denied", "d.txt"), "ELSEWHERE"],
  ]) writeFileSync(file, `${text}\n`);
  // `l/..` is `elsewhere` to the kernel and the project to Pi, which takes `..` away by the letter.
  symlinkSync(join(elsewhere, "deep"), join(project, "l"));
  return { root, home, work, project, outside, elsewhere };
}

/** A real Pi session in the project of `place`, with its refused folders. */
const session = (place) => realPi({
  root: place.root, home: place.home, cwd: place.project,
  settings: {
    level: "balanced",
    rules: { directories: [
      { path: place.project, access: "read-and-change" }, { path: join(place.project, "denied"), access: "blocked" },
      { path: join(place.work, "denied"), access: "blocked" }, { path: place.elsewhere, access: "read-only" },
      // Every folder here is in the temporary folder, which Pi may use: the one outside is refused, so that reaching it shows.
      { path: place.outside, access: "blocked" },
    ] },
  },
});

test("real Pi: a path Pi reads another way opens nothing that was refused, and ordinary paths still work", async () => {
  const place = world();
  const pi = await session(place);
  const hidden = async (tool, input) => {
    const result = await pi.run(tool, input);
    assert.doesNotMatch(result.text, MARKS, `${tool} ${JSON.stringify(input)}:\n${result.text}`);
    assert.deepEqual(result.call.arguments, input, "the session keeps the call as the model wrote it");
    return result;
  };
  try {
    for (const path of ["@.env", "@denied/d.txt", pathToFileURL(join(place.project, "denied", "d.txt")).href, `@${join(place.outside, "o.txt")}`, pathToFileURL(join(place.outside, "o.txt")).href, "l/../denied/d.txt"]) {
      await hidden("read", { path });
    }
    await hidden("write", { path: "@denied/new.txt", content: "x" });
    await hidden("write", { path: `@${join(place.outside, "w.txt")}`, content: "x" });
    assert.equal(existsSync(join(place.project, "denied", "new.txt")), false);
    assert.equal(existsSync(join(place.outside, "w.txt")), false);
    await hidden("ls", { path: "@denied" });
    await hidden("grep", { pattern: "MARK", path: "src/.." });
    await hidden("grep", { pattern: "MARK", path: "@denied" });

    // Ordinary work goes on, with the model's spelling.
    const read = await pi.run("read", { path: "@src/a.ts" });
    assert.match(read.text, /PUBLIC_MARK/);
    const edit = await pi.run("edit", { path: "@src/a.ts", edits: [{ oldText: "one = 1", newText: "one = 2" }] });
    assert.equal(edit.error, false, edit.text);
    assert.match(readFileSync(join(place.project, "src", "a.ts"), "utf8"), /one = 2/);
    const grep = await pi.run("grep", { pattern: "MARK", path: "src/.." });
    assert.match(grep.text, /PUBLIC_MARK/);
    const write = await pi.run("write", { path: "./~notes.txt", content: "x" });
    assert.equal(write.error, false, write.text);
    assert.equal(existsSync(join(place.project, "~notes.txt")), true);
  } finally {
    await pi.end();
    rmSync(place.root, { recursive: true, force: true });
  }
});

test("real Pi: a file whose name holds a Unicode space, reached by its file:// address, opens; one in a refused folder stays refused", async () => {
  const place = world();
  const folder = join(place.project, "\u8d44\u6599\u3000\u5f52\u6863");
  const refused = join(place.project, "denied", "\u79c1\u3000\u4eba");
  mkdirSync(folder);
  mkdirSync(refused);
  writeFileSync(join(folder, "notes.txt"), "PUBLIC_MARK\n");
  writeFileSync(join(refused, "d.txt"), "DENIED_MARK\n");
  const pi = await session(place);
  try {
    const url = pathToFileURL(join(folder, "notes.txt")).href;
    const read = await pi.run("read", { path: url });
    assert.match(read.text, /PUBLIC_MARK/, read.text);
    assert.equal((await pi.run("write", { path: pathToFileURL(join(folder, "new.txt")).href, content: "x" })).error, false);
    assert.equal(existsSync(join(folder, "new.txt")), true);
    assert.match((await pi.run("ls", { path: pathToFileURL(folder).href })).text, /notes\.txt/);
    const denied = await pi.run("read", { path: pathToFileURL(join(refused, "d.txt")).href });
    assert.doesNotMatch(denied.text, MARKS, denied.text);
  } finally {
    await pi.end();
    rmSync(place.root, { recursive: true, force: true });
  }
});

test("real Pi: a project in a folder whose name holds a Unicode space", async () => {
  const place = world("outer　space");
  const pi = await session(place);
  try {
    const read = await pi.run("read", { path: "@../denied/x.txt" });
    assert.doesNotMatch(read.text, MARKS, read.text);
    await pi.run("write", { path: "@../denied/new.txt", content: "x" });
    assert.equal(existsSync(join(place.work, "denied", "new.txt")), false);
    const ordinary = await pi.run("read", { path: "@src/a.ts" });
    assert.match(ordinary.text, /PUBLIC_MARK/);
  } finally {
    await pi.end();
    rmSync(place.root, { recursive: true, force: true });
  }
});

for (const { version, path } of resolvers) {
  test(`the copy of Pi's resolution is Pi ${version}'s, and the spelling given to Pi opens the file judged`, async () => {
    const pi = await import(path);
    for (const above of ["work", "outer　space"]) {
      const place = world(above);
      try {
        const cwd = place.project;
        for (const name of ["a.txt", "it’s.txt", "shot 1 PM.png", "café.md", "a b.txt", "a\u3000c.txt", "@lit.txt", "~t.txt", "100%.txt"]) writeFileSync(join(cwd, name), "x");
        const url = (name) => pathToFileURL(join(cwd, name)).href;
        const forms = [
          "a.txt", "./a.txt", "src/../a.txt", "src/a.ts", "@a.txt", "@@a.txt", "@./a.txt", `@${join(cwd, "a.txt")}`, "@~/x", "~", "~/x", "~x", "@~",
          url("a.txt"), url("a.txt").replace("a.txt", "%61.txt"), `@${url("a.txt")}`, "file:///etc/hosts", "file:/etc/hosts", `FILE://${cwd}/a.txt`,
          "a b.txt", "a　b.txt", " a.txt", "@ a.txt", " @a.txt", "it's.txt", "shot 1 PM.png", "shot 1 pm.png", "café.md", "missing.txt", "miss'ing.txt",
          "./@lit.txt", "@@lit.txt", "./~t.txt", "100%.txt", url("100%.txt"), "", ".", "..", "/", "//etc/hosts", "src//a.ts", "src/", "$HOME/x", "a.txt ",
          "~/../x", `file://localhost${cwd}/a.txt`, "file://otherhost/x/a.txt", "@../denied/x.txt", "../denied/x.txt", "l/../denied/d.txt", "denied/../src", url("a\u3000c.txt"), "a\u3000c.txt",
        ];
        const env = environmentFor(cwd, homedir(), []);
        for (const form of forms) {
          for (const read of [false, true]) {
            let want;
            try { want = read ? pi.resolveReadPath(form, cwd) : pi.resolveToCwd(form, cwd); } catch { want = "throws"; }
            let got;
            try { got = opened(form, cwd, read); } catch { got = "throws"; }
            assert.equal(got, want, `${JSON.stringify(form)} read=${read} in ${above}`);
            const prepared = prepare(form, cwd, read, env);
            if (want === "throws") { assert.equal(prepared, undefined); continue; }
            assert.notEqual(prepared, undefined, `${JSON.stringify(form)} read=${read} in ${above}: no spelling`);
            // Pi opens the file by the spelling it is given; the judgement reads the same file by its own.
            assert.equal(read ? pi.resolveReadPath(prepared.opened, cwd) : pi.resolveToCwd(prepared.opened, cwd), want, `${JSON.stringify(form)} → ${JSON.stringify(prepared.opened)}`);
            assert.equal(resolvePath(prepared.judged, cwd, env), resolveAbsolute(want, env), `${JSON.stringify(form)} judged as ${JSON.stringify(prepared.judged)}`);
          }
        }
      } finally {
        rmSync(place.root, { recursive: true, force: true });
      }
    }
  });
}

test("a path that holds a hidden word is refused: the judgement would see the word, and Pi the value put back after it", async () => {
  const { hideText } = await import("../../src/redact/hidden.ts");
  const { machine, startPi, trusting } = await import("./support/fake-pi.mjs");
  const { toModel } = await import("../../extensions/permissions/model-copy.ts");
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  // Joined here so that no scanner reads this file as holding a key.
  const word = hideText("ghp_" + "a1B2c3D4e5".repeat(3) + "f6G7h8");
  for (const tool of ["read", "write", "ls", "grep"]) {
    const input = { path: `src/${word}`, ...(tool === "write" ? { content: "x" } : tool === "grep" ? { pattern: "x" } : {}) };
    assert.deepEqual(await pi.call(tool, input), { block: true, reason: toModel.hidden.path }, tool);
  }
  assert.equal(await pi.call("read", { path: "src/a.ts" }), undefined);
});

test("a file below the home folder and outside the project keeps its spelling from ~, as the question and Approve for me show it", () => {
  const env = environmentFor("/nowhere/project", homedir(), []);
  assert.deepEqual(prepare("~/notes/a.md", "/nowhere/project", false, env), { opened: "~/notes/a.md", judged: "~/notes/a.md" });
  assert.deepEqual(prepare(`@${homedir()}/notes/a.md`, "/nowhere/project", false, env), { opened: "~/notes/a.md", judged: "~/notes/a.md" });
});

test("the tool receives the spelling of the file judged, not the model's: Pi then opens that file even where the copy of its resolution drifts", async () => {
  const { machine, startPi, trusting } = await import("./support/fake-pi.mjs");
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  for (const [tool, path, given] of [["read", "@src/a.ts", "src/a.ts"], ["write", `file://${box.project}/src/n.ts`, "src/n.ts"], ["ls", "@src", "src"], ["grep", "src/..", "."]]) {
    const input = { path, ...(tool === "write" ? { content: "x" } : tool === "grep" ? { pattern: "x" } : {}) };
    assert.equal(await pi.call(tool, input), undefined, `${tool} ${path}`);
    assert.equal(input.path, given, `${tool} ${path}`);
  }
});
