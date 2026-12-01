// Every dialog of /permissions has an opponent. While a dialog is open, another window changes what it shows or
// something next to it (rules, a model's suggestion, Approve for me, the sandbox, a new log entry); then the user answers.
// For every option of every dialog reached from the main page, what the answer wrote must be what the same answer writes
// with nothing changed, or nothing at all with the user told; it never writes over what the other window just changed,
// and it does not refuse what nothing changed. The dialogs are found by walking the pages, so a new page is covered
// without being named here. The machinery is in ../support/open-dialogs.mjs. Run by `npm run test:dialogs`, not by `npm test`.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import test from "node:test";
import { Worker } from "node:worker_threads";

import { explore, seeded, shown, signature } from "../support/open-dialogs.mjs";
import { limited } from "../../support/worker-limit.mjs";

/** The answers are about 10,000 small runs: the dialogs are found once, here, and each worker takes its share of them. */
const inWorker = (shard, shards, found) => {
  const worker = new Worker(new URL("../support/open-dialogs-worker.mjs", import.meta.url), { workerData: { shard, shards, ...found } });
  // A worker that hangs is ended, or it would keep this process open. The limit is on the work it did, not on the clock
  // (test/support/worker-limit.mjs): a worker needs about 70 seconds of it; the clock's limit is for one that only waits.
  const limit = limited(worker, `worker ${shard}`, { cpuSeconds: 600, clockSeconds: 3600 });
  const result = new Promise((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    // A worker that ended without a word has checked nothing: after its message this does nothing.
    worker.once("exit", (code) => reject(new Error(`worker ${shard} ended (${code}) without a result`)));
  });
  return { worker, done: Promise.race([result, limit.over]).finally(limit.stop) };
};

test("an answer writes what its dialog showed, or nothing and says so, whatever another window did meanwhile", async () => {
  const { box } = await seeded();
  const template = { box };
  const edges = await explore(template);
  // The key d exists only in the terminal: its lists are walked for that, and the rest is covered above.
  const pressed = (await explore(template, true)).filter((edge) => edge.terminal);
  const writing = [...edges, ...pressed].filter((edge) => edge.wrote.size);
  const dialogs = [...new Map(edges.map((edge) => [signature(edge.dialog), edge])).values()];
  assert.ok(writing.length > 100, `${writing.length} options that write found`);
  // Every row with d takes something away: one that wrote nothing would be left out of the answers above unseen.
  assert.ok(pressed.length >= 30, `${pressed.length} rows with d found`);
  assert.equal(pressed.filter((edge) => edge.wrote.size).length, pressed.length, "a row where d takes nothing away");
  const shards = Math.max(1, Math.min(4, availableParallelism() - 1));
  const workers = Array.from({ length: shards }, (_, shard) => inWorker(shard, shards, { box, writing, dialogs }));
  // One that failed ends the others: none is left working behind a test that is over.
  const parts = await Promise.all(workers.map((one) => one.done)).finally(() => { for (const one of workers) void one.worker.terminate(); });
  const answers = parts[0].answers;
  assert.equal(parts.reduce((sum, part) => sum + part.ran, 0), answers + dialogs.length);
  const failures = parts.flatMap((part) => part.failures);
  const kinds = new Map();
  for (const failure of failures) kinds.set(failure.wrong, (kinds.get(failure.wrong) ?? 0) + 1);
  const report = failures.map((failure) => `- ${failure.wrong}: ${failure.where} [${failure.mutation}]\n  intended: ${shown(failure.intended).replaceAll("\n", "\n            ")}\n  wrote:    ${shown(failure.run.wrote).replaceAll("\n", "\n            ")}\n  other:    ${shown(failure.run.mutated).replaceAll("\n", "\n            ")}`);
  if (process.env.OPEN_DIALOGS_REPORT) await writeFile(process.env.OPEN_DIALOGS_REPORT, `${answers} answers, ${dialogs.length} dialogs\n${[...kinds].map(([kind, count]) => `${count} ${kind}`).join("\n")}\n\n${report.join("\n")}\n`);
  assert.equal(failures.length, 0, `${[...kinds].map(([kind, count]) => `${count} ${kind}`).join("; ")}\n${report.slice(0, 20).join("\n")}`);
});
