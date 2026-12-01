// No test makes a folder in the temporary folder by itself: test/support/temporary.mjs makes it and takes it away
// (it says why). This scans every test file and its support files, of every extension. A guard against doing so by
// mistake, not a proof: it reads the text.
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
const found = (file) => readFileSync(file, "utf8").split("\n").flatMap((line, index) => {
  if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return [];
  return RULES.filter(([pattern]) => pattern.test(line)).map(([, use]) => `${file}:${index + 1}: ${use}\n    ${line.trim().slice(0, 160)}`);
});

test("no test makes a folder in the temporary folder but through test/support/temporary.mjs", () => {
  assert.ok(files.length > 60, `${files.length} test files found`);
  const lines = files.flatMap(found);
  assert.equal(lines.length, 0, `\n${lines.join("\n")}`);
});

test("the scan finds what it is for", () => {
  const lines = (text) => RULES.filter(([pattern]) => pattern.test(text)).length;
  for (const wrong of ['const dir = mkdtempSync(join(tmpdir(), "x-"));', 'import { tmpdir } from "node:os";', 'const { tmpdir: where } = await import("node:os");', 'const root = await mkdtemp("/tmp/plp-x-");', "const dir = mkdtempSync(`/tmp/x-`);", "const base = os.tmpdir();", 'const dir = mkdtempSync(join(process.env.TMPDIR, "review-direct-"));', 'import { mkdtemp } from "node:fs/promises";'])
    assert.ok(lines(wrong) > 0, wrong);
  for (const right of ['const dir = temporarySync("x-");', 'const root = await temporary("plp-sock-", { short: true });', 'command: "printf \'%s\' \\"$TMPDIR\\""'])
    assert.equal(lines(right), 0, right);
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
    assert.ok(path.startsWith("/tmp/plp-tests/"), path);
    assert.equal(existsSync(path), false, `${mainUses ? "main used another root" : "only the worker used it"}: ${path} left`);
  }
});
