// No test makes a folder in the temporary folder by itself, or removes one it was given: test/support/temporary.mjs
// makes it and takes it away when the process ends (it says why). This scans every test file and its support files, of
// every extension. A guard against doing so by mistake, not a proof: it reads the text.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOTS = ["test", ...readdirSync("extensions").map((name) => join("extensions", name, "test"))];
const files = ROOTS.flatMap((root) => { try { return readdirSync(root, { recursive: true }).map((name) => join(root, String(name))); } catch { return []; } })
  .filter((file) => file.endsWith(".mjs") && file !== join("test", "support", "temporary.mjs") && file !== join("test", "temporary-in-tests.test.mjs"));

const RULES = [
  [/\btmpdir\b/,"the temporary folder: temporary or temporarySync of test/support/temporary.mjs"],
  // Any folder made by mkdtemp but in test/support/temporary.mjs (one made in $TMPDIR was not found).
  [/\bmkdtemp(?:Sync)?\b/, "a folder of its own: temporary or temporarySync of test/support/temporary.mjs ({ short: true } for a short path)"],
];
// The names a file gives to folders of temporary.mjs, and what removes one of them whole. At the end of a test something it
// started can still write there (a sound's command, a session just closed): the removal then failed with ENOTEMPTY.
const GIVEN = /^=\s*(?:await\s+)?(?:realpathSync\(\s*)?(?:await\s+)?temporary(?:Sync)?\(/;
const REMOVED = /\brm(?:Sync)?\(\s*(?:\w+\.)*(\w+)\s*,\s*\{[^}]*\brecursive:\s*true\b/g;
/** The removals of a name whose last value before them came from temporary.mjs: another test may use the same name for a folder inside its own. */
function removals(text) {
  return [...text.matchAll(REMOVED)].filter(({ 1: name, index }) => {
    const last = [...text.slice(0, index).matchAll(new RegExp(`\\b${name}\\s*(?==[^=>])`, "g"))].at(-1);
    return last !== undefined && GIVEN.test(text.slice(last.index + last[0].length));
  }).map((match) => ({ line: text.slice(0, match.index).split("\n").length, text: match[0] }));
}
const found = (file) => readFileSync(file, "utf8").split("\n").flatMap((line, index) => {
  if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return [];
  return RULES.filter(([pattern]) => pattern.test(line)).map(([, use]) => `${file}:${index + 1}: ${use}\n    ${line.trim().slice(0, 160)}`);
});

test("no test makes a folder in the temporary folder but through test/support/temporary.mjs", () => {
  assert.ok(files.length > 60, `${files.length} test files found`);
  const lines = files.flatMap(found);
  assert.equal(lines.length, 0, `\n${lines.join("\n")}`);
});

test("no test removes a folder that test/support/temporary.mjs gave it", () => {
  const lines = files.flatMap((file) => removals(readFileSync(file, "utf8")).map((one) => `${file}:${one.line}: leave it: it goes when the process ends. To test a folder that goes away, make one inside it\n    ${one.text}`));
  assert.equal(lines.length, 0, `\n${lines.join("\n")}`);
});

test("the scan of removals finds what it is for", () => {
  for (const wrong of ['const home = temporarySync("x-");\ntry {} finally { rmSync(home, { recursive: true, force: true }); }', 'const root = realpathSync(temporarySync("x-"));\nrmSync(place.root, { force: true, recursive: true });', 'const under = await temporary("x-");\nawait rm(under, { recursive: true });', 'function harness({ dir = temporarySync("x-") }) {\n  return { done: () => rmSync(dir, {\n    recursive: true,\n  }) };\n}'])
    assert.equal(removals(wrong).length, 1, wrong);
  for (const right of ['const drive = join(temporarySync("x-"), "drive");\nrmSync(drive, { recursive: true });', 'const home = temporarySync("x-");\nrmSync(join(home, "agent"), { recursive: true });', 'const home = temporarySync("x-");\nrmSync(file, { force: true });', 'const home = temporarySync("x-");\n}\nconst home = join(box, "home");\nrmSync(home, { recursive: true });', 'const home = temporarySync("x-");\nrmSync(home, { recursive: false });'])
    assert.equal(removals(right).length, 0, right);
});

test("the scan finds what it is for", () => {
  const lines = (text) => RULES.filter(([pattern]) => pattern.test(text)).length;
  for (const wrong of ['const dir = mkdtempSync(join(tmpdir(), "x-"));', 'import { tmpdir } from "node:os";', 'const { tmpdir: where } = await import("node:os");', 'const root = await mkdtemp("/tmp/plp-x-");', "const dir = mkdtempSync(`/tmp/x-`);", "const base = os.tmpdir();", 'const dir = mkdtempSync(join(process.env.TMPDIR, "review-direct-"));', 'import { mkdtemp } from "node:fs/promises";'])
    assert.ok(lines(wrong) > 0, wrong);
  for (const right of ['const dir = temporarySync("x-");', 'const root = await temporary("plp-sock-", { short: true });', 'command: "printf \'%s\' \\"$TMPDIR\\""'])
    assert.equal(lines(right), 0, right);
});

// Two accounts of one computer run the tests: the first made /tmp/plp-tests, and every test of the other that needed a
// short path failed, as it could not write there.
test("each account of the computer has folders of its own, also in /tmp", async () => {
  const { execFileSync } = await import("node:child_process");
  const paths = (uid) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { rmdirSync } from "node:fs";
    import { dirname } from "node:path";
    process.getuid = () => ${uid};
    const { temporarySync } = await import("./test/support/temporary.mjs");
    const made = [temporarySync("x-"), temporarySync("x-", { short: true })];
    console.log(JSON.stringify(made));
    // After the folders of the process are gone: the made-up account leaves nothing.
    process.once("exit", () => { for (const root of new Set(made.map((path) => dirname(dirname(path))))) rmdirSync(root); });
  `], { encoding: "utf8" }));
  // No account has these numbers.
  const [one, other] = [paths(4_000_000_001), paths(4_000_000_002)];
  for (const [index, path] of one.entries()) {
    assert.match(path, /\/plp-tests-4000000001\//);
    assert.match(other[index], /\/plp-tests-4000000002\//);
  }
  assert.ok(one[1].startsWith("/tmp/plp-tests-4000000001/"), one[1]);
});

// A worker's folder outlived a process that ended normally when the main thread had made no
// folder under that root itself. A process that starts workers through test/support/worker-limit.mjs owns their folders.
test("a worker's folders go when the process that started it ends, also under a root its main thread never used", async () => {
  const { execFileSync } = await import("node:child_process");
  const { existsSync } = await import("node:fs");
  const parent = (mainUses) => `
    import { Worker } from "node:worker_threads";
    import { limited } from "./test/support/worker-limit.mjs";
    ${mainUses ? 'const { temporarySync } = await import("./test/support/temporary.mjs"); temporarySync("main-");' : ""}
    const worker = new Worker('import { temporarySync } from "./test/support/temporary.mjs"; import { parentPort } from "node:worker_threads"; parentPort.on("message", () => {}); parentPort.postMessage(temporarySync("case-", { short: true }));', { eval: true, type: "module" });
    const limit = limited(worker, "case", { cpuSeconds: 30, clockSeconds: 600 });
    const path = await new Promise((resolve) => worker.once("message", resolve));
    limit.stop();
    await worker.terminate();
    console.log(path);
  `;
  for (const mainUses of [false, true]) {
    const path = execFileSync(process.execPath, ["--input-type=module", "-e", parent(mainUses)], { encoding: "utf8" }).trim();
    assert.ok(path.startsWith(`/tmp/plp-tests-${process.getuid()}/`), path);
    assert.equal(existsSync(path), false, `${mainUses ? "main used another root" : "only the worker used it"}: ${path} left`);
  }
});
