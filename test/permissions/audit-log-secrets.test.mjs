// The log holds no secret that the masking of text sent to a model would hide: it is read when something is debugged.
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { quick } from "../support/pace.mjs";
import { createAuditLog } from "../../src/permissions/audit-log.ts";
import { machine, startPi, trusting } from "./support/fake-pi.mjs";
import { temporary } from "../support/temporary.mjs";

const SECRET = "exampleSecret42exampleSecret42";
const entry = (summary, extra = {}) => ({ time: "2026-11-01T12:00:00.000Z", tool: "bash", outcome: "allow", decision: "allow", reason: "readonly-command", by: "default", summary, ...extra });
const logged = async (directory) => {
  const names = (await readdir(directory)).filter((name) => /^log\..*\.jsonl$/.test(name));
  return (await Promise.all(names.map((name) => readFile(join(directory, name), "utf8")))).join("");
};
const fresh = async () => {
  const directory = join(await temporary("plp-log-"), "permission-runtime");
  return { directory, log: createAuditLog({ directory, flushAfterMs: 5 }) };
};

test("the summary, the paths, the judgement and the debug input are written with secrets hidden", async () => {
  const { directory, log } = await fresh();
  const command = `curl -H "Authorization: Bearer ${SECRET}" https://example.com`;
  log.record(entry(command, { paths: [`read:/tmp/ghp_${"a1B2".repeat(9)}`], delegate: { reason: `it holds ${`ghp_${"a1B2".repeat(9)}`}` }, input: { command, token: SECRET } }));
  await log.flush();
  const written = await logged(directory);
  assert.equal(written.includes(SECRET), false, written);
  assert.equal(written.includes("a1B2a1B2"), false, written);
  assert.match(written, /curl -H/, "the command stays readable");
});

test("a command is hidden before it is cut, so that a cut cannot leave a part of a secret that no longer looks like one", async () => {
  const { directory, log } = await fresh();
  log.record(entry(`curl -s ${"-v ".repeat(50)} -H "Authorization: Bearer ${SECRET}" https://example.com`));
  await log.flush();
  const { summary } = JSON.parse(await logged(directory));
  assert.ok(summary.length <= 200, summary);
  assert.equal(summary.includes("exampleSecret"), false, summary);
});

test("an entry not yet written and the same one read back are one entry, and each shows the secret hidden", async () => {
  const { log } = await fresh();
  log.record(entry(`curl -H "Authorization: Bearer ${SECRET}" https://example.com`));
  await log.flush();
  const latest = await log.latest(5);
  assert.equal(latest.length, 1);
  assert.equal(JSON.stringify([latest, log.recent()]).includes(SECRET), false);
});

test("an ordinary command and path are written as they are, and a rule offered stays in memory", async () => {
  const { directory, log } = await fresh();
  const suggestion = { kind: "command", prefix: ["npm", "test"] };
  log.record(entry("npm test -- --grep login", { paths: ["read:/Users/kim/dev/app/src/index.ts"], suggestion }));
  await log.flush();
  const [line] = (await logged(directory)).trim().split("\n").map((text) => JSON.parse(text));
  assert.equal(line.summary, "npm test -- --grep login");
  assert.deepEqual(line.paths, ["read:/Users/kim/dev/app/src/index.ts"]);
  assert.deepEqual(log.recent().at(-1).suggestion, suggestion);
});

test("a very long command costs the gate no noticeable time and no secret", async () => {
  const { directory, log } = await fresh();
  await quick(1000, () => { log.record(entry(`curl -H "Authorization: Bearer ${SECRET}" https://example.com\n`.repeat(30_000))); }, "record, which only queues,");
  await log.flush();
  const written = await logged(directory);
  assert.equal(written.includes(SECRET), false);
  assert.equal(JSON.parse(written).summary, "curl…", "the program stays");
});

test("through the gate, a secret past where a summary is cut does not reach the log in part", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { hasUI: false, mode: "print" });
  await pi.bash(`curl -s ${"-v ".repeat(50)} -H "Authorization: Bearer ${SECRET}" https://example.com`);
  await pi.fire("session_shutdown");
  const written = await logged(join(box.runtimeDir, "permissions", "logs"));
  assert.ok(written.length > 0);
  assert.equal(written.includes("exampleSecret"), false, written);
});

test("an oversized command keeps only a plain program name, whatever its first word holds", async () => {
  for (const [command, kept] of [
    [`TOKEN="${"secretvalue".repeat(25)}" cmd ${"x".repeat(66_000)}`, "bash…"],
    [`TOKEN='${"secretvalue".repeat(25)}' cmd ${"x".repeat(66_000)}`, "bash…"],
    [`${"secretvalue".repeat(25)} ${"x".repeat(66_000)}`, "bash…"],
    [`/usr/bin/curl ${"x".repeat(66_000)}`, "/usr/bin/curl…"],
  ]) {
    const { directory, log } = await fresh();
    log.record(entry(command));
    await log.flush();
    assert.equal(JSON.parse(await logged(directory)).summary, kept);
  }
});

test("a directory rule that holds a secret stays out of the file; a plain one is kept for the habit count", async () => {
  const { directory, log } = await fresh();
  const token = `ghp_${"a1B2".repeat(9)}`;
  const offered = [{ kind: "directory", path: `/tmp/${token}`, access: "read-and-change" }, { kind: "directory", path: "/tmp/plain", access: "read-and-change" }];
  log.record(entry("touch x", { offered }));
  await log.flush();
  const line = JSON.parse(await logged(directory));
  assert.deepEqual(line.offered, [offered[1]]);
});

test("a rule offered for one push is kept for the habit count; one that is longer than names is not", async () => {
  const { directory, log } = await fresh();
  const push = { kind: "command", prefix: ["git", "push", "origin", "feature/x"] };
  log.record(entry("git push origin feature/x", { offered: [push, { kind: "command", prefix: ["git", "push", "origin", `ghp_${"a1B2".repeat(9)}`] }, { kind: "command", prefix: ["./deploy", "a", "b"] }, { kind: "command", prefix: ["git", "commit", "-m", "words"] }] }));
  await log.flush();
  assert.deepEqual(JSON.parse(await logged(directory)).offered, [push]);
});

test("two decisions that read the same once hidden stay two, and one that could not be written is counted once", async () => {
  const { log } = await fresh();
  const time = "2026-11-01T12:00:00.000Z";
  log.record(entry("curl --password firstSecret u", { time, outcome: "allow" }));
  log.record(entry("curl --password otherSecret u", { time, outcome: "deny" }));
  await log.flush();
  assert.deepEqual((await log.latest(5)).map((item) => item.outcome), ["allow", "deny"]);

  const parent = await temporary("plp-log-");
  const directory = join(parent, "permission-runtime");
  const broken = createAuditLog({ directory, flushAfterMs: 5 });
  broken.record(entry("curl --password firstSecret u", { time, outcome: "allow" }));
  await broken.flush();
  await rm(directory, { recursive: true, force: true });
  await writeFile(directory, "");
  broken.record(entry("curl --password otherSecret u", { time, outcome: "deny" }));
  await broken.flush();
  await rm(directory);
  await mkdir(directory);
  await writeFile(join(directory, "log.2026-11-01.jsonl"), `${JSON.stringify(broken.recent()[0])}\n`);
  assert.equal(broken.summary().lost, 1);
  assert.deepEqual((await broken.latest(5)).map((item) => item.outcome).sort(), ["allow", "deny"]);
  assert.equal(await broken.countSince(time), 2);
});

test("a file tool's summary is not cut before the log hides it", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box, { hasUI: false, mode: "print" });
  const token = `ghp_${"a1B2".repeat(9)}`;
  await pi.call("read", { path: join(box.outside, "d".repeat(Math.max(1, 182 - box.outside.length)), token) });
  await pi.fire("session_shutdown");
  const written = await logged(join(box.runtimeDir, "permissions", "logs"));
  assert.ok(written.length > 0);
  assert.equal(written.includes("ghp_a1B2"), false, written);
});

test("an id is the log's own, whatever a caller gives", async () => {
  const { log } = await fresh();
  log.record(entry("echo one", { id: "same" }));
  log.record(entry("echo two", { id: "same" }));
  await log.flush();
  assert.deepEqual((await log.latest(5)).map((item) => item.summary).sort(), ["echo one", "echo two"]);
});

test("Recent decisions opens the decision chosen, whatever was recorded meanwhile", async () => {
  const box = await machine();
  await trusting(box);
  const pi = await startPi(box);
  const log = createAuditLog({ directory: join(box.runtimeDir, "permissions", "logs") });
  const time = new Date().toISOString();
  const decided = (password, path) => ({ time, session: "s1", project: box.project, tool: "bash", outcome: "allow", decision: "ask", reason: "no-command-rule", by: "user", answer: "once", summary: `curl --password ${password}`, offered: [{ kind: "directory", path, access: "read-and-change" }] });
  log.record(decided("firstSecret", box.outside));
  await log.flush();
  await pi.page("log", async (_title, options) => {
    log.record(decided("otherSecret", box.shared));
    await log.flush();
    return options[0];
  }, "Always allow");
  const saved = pi.permissions.rules.current().entries.filter((item) => item.rule.type === "directory").map((item) => JSON.stringify(item.rule));
  assert.equal(saved.some((rule) => rule.includes(box.shared)), false, saved.join());
  await pi.fire("session_shutdown");
});
