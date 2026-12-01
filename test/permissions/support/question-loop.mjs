// In a worker, so that a test can give up on a question that never settles: see settings-recovery.test.mjs.
import { mkdirSync, writeFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";

import { layoutOf } from "../../../src/permissions/storage/layout.ts";
import { machine, startPi, trusting } from "./fake-pi.mjs";
import { writeSettings } from "./settings.mjs";
import { tick } from "../../support/time.mjs";

const allow = (_title, options) => options.find((option) => option.startsWith("Allow once"));
const box = await machine();
await trusting(box);
const { grants, state } = layoutOf(box.runtimeDir);
mkdirSync(state, { recursive: true });
if (workerData.name === "grants") {
  writeFileSync(grants, "{ not json");
  const pi = await startPi(box, { answer: allow });
  const rules = pi.permissions.rules;
  const allowed = (await pi.bash("npm test")) === undefined;
  rules.checkStale(true);
  const before = rules.current().version;
  rules.checkStale(true);
  const versionMoved = rules.current().version !== before;
  writeFileSync(grants, JSON.stringify({ version: 1 }));
  rules.checkStale(true);
  parentPort.postMessage({ allowed, shown: pi.ui.selects.length, versionMoved, afterMend: rules.current().version !== before && !rules.current().readError });
} else {
  // Paused while this waits behind a question already open.
  let release;
  const pi = await startPi(box, { answer: (title, options) => new Promise((done) => { release = () => done(allow(title, options)); }) });
  const first = pi.bash("npm test");
  while (!release) await tick();
  const second = pi.bash("make build");
  await tick();
  writeSettings(box.runtimeDir, {});
  writeFileSync(box.settings, "{");
  pi.permissions.rules.checkStale(true);
  release();
  const results = await Promise.all([first, second]);
  parentPort.postMessage({ settled: true, allowedByAnswer: results.some((result) => result === undefined) });
}
