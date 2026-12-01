// One worker of the open-dialogs test: answers its share of the dialogs the test found, with every change of another window, and
// reports what went wrong. What is compared is in open-dialogs.mjs.
import { parentPort, workerData } from "node:worker_threads";

import { MUTATIONS, pool, walk, wrongs } from "./open-dialogs.mjs";

// The test found the dialogs once, from the seeded machine it hands over: a walk needs only that machine's files.
const { shard, shards, box, writing, dialogs } = workerData;
const template = { box };
const mine = (_, index) => index % shards === shard;
// Each change once before this window has read it, and once after (a page that reads what it
// acts on when it acts went wrong only once it knew of the change).
const cases = writing.flatMap((edge) => MUTATIONS.flatMap((mutation) => [false, true].map((known) => ({ edge, mutation, known }))));
const share = cases.filter(mine);
const runs = await pool(share, 8, ({ edge, mutation, known }) => walk(template, edge.path, edge.option, mutation.apply, known, edge.terminal === true));
const failures = share.flatMap(({ edge, mutation, known }, index) => wrongs(edge.wrote, runs[index], edge.option, edge.next)
  .map((wrong) => ({ wrong, where: edge.trail.map((label) => label.split("\n")[0].slice(0, 48)).join(" > "), mutation: `${mutation.name}${known ? ", known here" : ""}`, intended: edge.wrote, run: runs[index] })));
// Esc writes nothing, whatever changed meanwhile.
const closing = dialogs.filter(mine);
const cancelled = await pool(closing, 8, (edge) => walk(template, edge.path, undefined, MUTATIONS.find((mutation) => mutation.name === "a folder added").apply));
closing.forEach((edge, index) => { if (cancelled[index].wrote.size) failures.push({ wrong: "Esc wrote something", where: edge.trail.slice(0, -1).join(" > "), mutation: "a folder added", intended: new Map(), run: cancelled[index] }); });
parentPort.postMessage({ answers: cases.length, ran: share.length + closing.length, failures });
