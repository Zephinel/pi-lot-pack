// The same scene uses the same component in every extension of this package.
// Every extension under extensions/ is scanned, so a new one is held to this without being named here. These checks catch
// the natural ways to bypass the shared components, not a wrong choice among them or a bypass made on purpose (renaming
// `ui`, destructuring it): those are for review.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readsSource } from "./support/mutation.mjs";

const extensionFiles = readdirSync("extensions", { recursive: true })
  .map(String)
  // Pi loads JavaScript extensions as well as TypeScript ones.
  .filter((name) => /\.(?:ts|js|mjs)$/.test(name) && !name.split("/").includes("test") && !name.split("/").includes("node_modules"))
  .map((name) => join("extensions", name));

const code = (file) => readFileSync(file, "utf8").split("\n").filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).join("\n");

/** The only files that draw. A scene they do not cover is added to extensions/shared/, for every extension. */
const VIEWS = new Set([
  "extensions/shared/prompt-view.ts",
  "extensions/shared/screen-view.ts",
  "extensions/shared/list-view.ts",
  "extensions/shared/note-view.ts",
  "extensions/permissions/pages/look-view.ts",
  // The footer is a scene no other extension has, so it has no shared component.
  "extensions/super-footer/view.ts",
  // Pi's own input box with its bottom border in moving colors, the line above the footer:
  // an input box no other extension draws.
  "extensions/super-footer/editor-line.ts",
  // The footer itself, from sample data, as a preview on its settings pages: the footer's scene.
  "extensions/super-footer/preview.ts",
  // The footer drawn by the same view for the browser page, read back into runs of colored text: its scene.
  "extensions/super-footer/web/render.ts",
]);
/** What opens the one view. */
const SCREEN = "extensions/shared/screen.ts";
/** What Pi's main package gives that draws nothing. Anything else from it counts as drawing, until it is added here. */
const NOT_DRAWING = new Set([
  "VERSION", "parseSkillBlock", "createBashToolDefinition", "createLocalBashOperations", "getShellConfig", "getAgentDir", "getPackageDir",
  "createAgentSession", "createExtensionRuntime", "defineTool", "ModelRuntime", "ProjectTrustStore", "SessionManager", "SettingsManager",
  "createEditToolDefinition", "createFindToolDefinition", "createGrepToolDefinition", "createLsToolDefinition", "createReadToolDefinition", "createWriteToolDefinition",
]);

/** What an extension may take from pi-tui: it reads, and draws nothing. Pi's keys, to know which one is Pi's. */
const NOT_DRAWING_TUI = new Set(["getKeybindings"]);

/** Whether a source takes something that draws from Pi's packages, by import or export, static or dynamic. */
const drawsWithPi = (source) => {
  if (/import\(\s*["']@earendil-works\/pi-(?:tui|coding-agent)[^"']*["']\s*\)/.test(source)) return true;
  for (const [, type, names, from] of source.matchAll(/(?:import|export)\s+(type\s+)?([^;"']*?)\s*from\s+["'](@earendil-works\/pi-(?:tui|coding-agent)[^"']*)["']/g)) {
    if (type) continue;
    const values = names.replace(/^\{|\}$/g, "").split(",").map((name) => name.trim()).filter((name) => name && !name.startsWith("type "));
    const drawing = values.filter((name) => !(from.includes("pi-tui") ? NOT_DRAWING_TUI : NOT_DRAWING).has(name.split(/\s+as\s+/)[0]));
    if (drawing.length) return true;
  }
  return false;
};
const opensView = (source) => /\.custom\b\??\.?\s*[<(]/.test(source);
/** Pi's own dialog: from the context a command is given, or in a file with no flow at all. */
const usesPiDialog = (source) => /\bctx\??\.ui\??\.(?:select|input|confirm|editor)\b/.test(source)
  || (/\bui\??\.(?:select|input|confirm|editor)\??\.?\(/.test(source) && !/\bhold\(/.test(source));
const SENTENCE = /(["'`])(?:[A-Z][a-z']+(?: [A-Za-z'`]+){1,}[.?…:]?|[A-Z][a-z]+…)\1/;
/** A sentence or label in the code. What is thrown goes to a log or a catch, never to the screen as it is. */
const holdsWords = (source) => /\.(?:notify|select|confirm|input)\??\.?\(\s*["'`]/.test(source)
  || /\.notify\??\.?\([^,)]*["'`][A-Z]/.test(source)
  || source.split("\n").some((line) => !line.includes("new Error(") && SENTENCE.test(line.replace(/\/\/.*$/, "")));
const isCopyFile = (name) => /(?:^|\/)(?:[a-z]+-)?copy\.ts$/.test(name);

/** Which extension a path belongs to. Modules under src/ with no extension of their name are for whoever needs them. */
const ownerOf = (parts) => {
  if (parts[0] === "extensions") return parts[1];
  if (parts[0] === "src" && (parts[1] === "permissions" || parts[1] === "toolsets")) return parts[1];
  return undefined;
};
/** The imports of `file` that break the rule: shared imports no extension and nothing under src/, and an extension reaches another only through shared. */
const crossings = (file, source) => {
  const owner = file.split("/")[1];
  return [...source.matchAll(/(?:from\s+|import\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g)].map((found) => found[1]).filter((target) => {
    const parts = join(file, "..", target).split("/");
    if (owner === "shared") return parts[0] === "src" || (parts[0] === "extensions" && parts[1] !== "shared");
    const other = ownerOf(parts);
    return other !== undefined && other !== owner && other !== "shared";
  });
};

test("the scan reads JavaScript extension files as well as TypeScript ones", () => {
  assert.ok(extensionFiles.includes("extensions/super-footer/web/page/page.js"), "a .js file in extensions/ is scanned");
  assert.ok(extensionFiles.includes("extensions/copy-shortcut/index.ts"));
});

test("only the shared views import Pi's drawing components", () => {
  for (const file of extensionFiles.filter((name) => !VIEWS.has(name))) {
    assert.equal(drawsWithPi(code(file)), false, `${file} draws by itself. Use hold and dialogs, or add the scene to extensions/shared/`);
  }
});

test("only the shared views and the one view call ui.custom", () => {
  for (const file of extensionFiles.filter((name) => !VIEWS.has(name) && name !== SCREEN)) {
    assert.equal(opensView(code(file)), false, `${file} opens a view by itself. Use hold`);
  }
});

test("an extension's question, list or text box goes through hold", () => {
  // The permission extension's own files get a held context from their callers, and the shared ones are what holds: their screen tests prove that.
  for (const file of extensionFiles.filter((name) => !name.startsWith("extensions/permissions/") && !name.startsWith("extensions/shared/"))) {
    assert.equal(usesPiDialog(code(file)), false, `${file} opens Pi's own dialog. Use it from the context of hold`);
  }
});

/**
 * Questions a page asks in a loop of its own, in the loop or in a function of the same file that it calls. The shared
 * component asks again (`again`) and one after another (`each`), so that it knows where leaving one goes and the keys say it.
 */
const askedInLoops = (source) => {
  /** Where the bracket opened at `at` closes. */
  const closes = (at) => { let deep = 0; for (let i = at; i < source.length; i++) { if ("([{".includes(source[i])) deep++; else if (")]}".includes(source[i]) && --deep === 0) return i; } return source.length; };
  /** What runs from `at`: a block, or up to the end of the statement. */
  const body = (at) => {
    const start = at + source.slice(at).search(/\S/);
    if (source[start] === "{") return source.slice(start, closes(start) + 1);
    let i = start;
    for (; i < source.length && !";)]}".includes(source[i]); i++) if ("([{".includes(source[i])) i = closes(i);
    return source.slice(start, i);
  };
  const functions = new Map();
  for (const found of source.matchAll(/\bfunction (\w+)(?:<[^(]*>)?\(/g)) { const end = closes(found.index + found[0].length - 1); functions.set(found[1], body(source.indexOf("{\n", end))); }
  for (const found of source.matchAll(/\bconst (\w+) = (?:async )?\(/g)) {
    const end = closes(found.index + found[0].length - 1);
    const arrow = /^(?:: [^=]*(?:=> [^=]*)?)? => /.exec(source.slice(end + 1));
    if (arrow) functions.set(found[1], body(end + 1 + arrow[0].length));
  }
  const asks = (text, seen = new Set()) => /\.ask\(/.test(text) || [...text.matchAll(/(?<![.\w])(\w+)\(/g)].some(([, name]) => functions.has(name) && !seen.has(name) && asks(functions.get(name), seen.add(name)));
  return [...source.matchAll(/(?<![.\w])(?:for(?: await)?|while) \(/g)]
    .filter((found) => asks(body(closes(found.index + found[0].length - 1) + 1)))
    .map((found) => source.slice(0, found.index).split("\n").length);
};

test("no page asks its questions in a loop of its own", () => {
  const pages = extensionFiles.filter((file) => !file.startsWith("extensions/shared/") && /from "[^"]*shared\/dialog\.ts"/.test(readFileSync(file, "utf8")));
  assert.ok(pages.length > 5, pages.join());
  assert.deepEqual(pages.flatMap((file) => askedInLoops(readFileSync(file, "utf8")).map((line) => `${file}:${line}`)), []);
  assert.deepEqual(askedInLoops("for (;;) {\n if (await ui.ask(a)) break; }"), [1]);
  assert.deepEqual(askedInLoops("const one = async () => { await ui.ask(a); };\nfor (const x of y) await one(x);"), [2]);
  assert.deepEqual(askedInLoops("await ui.each(y, a); for (const x of y) save(x);"), []);
});

test("what the user reads comes from a copy file", { skip: readsSource }, () => {
  for (const file of extensionFiles.filter((name) => !isCopyFile(name))) {
    assert.equal(holdsWords(code(file)), false, `${file} holds words the user reads. Move them to its copy file`);
  }
});

test("extensions/shared imports no extension, and an extension reaches another only through it", () => {
  for (const file of extensionFiles) assert.deepEqual(crossings(file, code(file)), [], `${file}: move what they share to extensions/shared/`);
});

test("the checks catch what they are for", () => {
  for (const source of [
    'import { Input } from "@earendil-works/pi-tui";',
    'import { keyHint } from "@earendil-works/pi-coding-agent";',
    'import * as pi from "@earendil-works/pi-coding-agent";',
    'export { Input } from "@earendil-works/pi-tui";',
    'export * from "@earendil-works/pi-tui";',
    'const { DynamicBorder } = await import("@earendil-works/pi-coding-agent");',
    'const tui = await import("@earendil-works/pi-tui");',
    'import { SomethingNew } from "@earendil-works/pi-coding-agent";',
  ]) assert.equal(drawsWithPi(source), true, source);
  for (const source of [
    'import type { KeyId } from "@earendil-works/pi-tui";',
    'import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";',
    'import { type ExtensionAPI, parseSkillBlock } from "@earendil-works/pi-coding-agent";',
  ]) assert.equal(drawsWithPi(source), false, source);

  for (const source of ["ctx.ui.custom(view)", "ui.custom?.(view)", "ui.custom<Foo<Bar>>(view)"]) assert.equal(opensView(source), true, source);

  assert.equal(usesPiDialog('await ctx.ui.input("x")'), true);
  assert.equal(usesPiDialog('const s = hold(ctx); await s.context.ui.input(title); await ctx.ui.input(title);'), true, "a flow elsewhere in the file does not cover it");
  assert.equal(usesPiDialog('({ ui }) => ui.confirm(a, b)'), true);
  assert.equal(usesPiDialog("const s = hold(ctx); await s.context.ui.input(title);"), false);

  for (const source of ['ui.notify("Saved it")', 'notify(ok ? "Saved it" : "Not saved")', 'ui.list(() => ({ title: "Choose a thing" }))']) assert.equal(holdsWords(source), true, source);
  for (const source of ['ui.notify(words.saved, "info")', 'throw new Error("Clipboard copy cancelled")']) assert.equal(holdsWords(source), false, source);

  assert.deepEqual(crossings("extensions/shared/a.ts", 'import { x } from "../permissions/copy.ts";'), ["../permissions/copy.ts"]);
  assert.deepEqual(crossings("extensions/shared/a.ts", 'import "../permissions/copy.ts";'), ["../permissions/copy.ts"]);
  assert.deepEqual(crossings("extensions/shared/a.ts", 'import { x } from "../../src/permissions/a.ts";'), ["../../src/permissions/a.ts"]);
  assert.deepEqual(crossings("extensions/new/a.ts", 'const m = await import("../../src/permissions/a.ts");'), ["../../src/permissions/a.ts"]);
  assert.deepEqual(crossings("extensions/new/a.ts", 'import { x } from "../notifier/copy.ts";'), ["../notifier/copy.ts"]);
  assert.deepEqual(crossings("extensions/new/a.ts", 'import { hold } from "../shared/screen.ts";'), []);
  assert.deepEqual(crossings("extensions/permissions/a.ts", 'import { x } from "../toolsets/copy.ts";'), ["../toolsets/copy.ts"]);
  assert.deepEqual(crossings("extensions/toolsets/a.ts", 'import { x } from "../../src/investigation/store.ts";'), []);
  assert.deepEqual(crossings("extensions/toolsets/a.ts", 'import type { x } from "../permissions/sandbox.ts";'), ["../permissions/sandbox.ts"]);
});
