// Two computers for the step before Pi starts: computer A has pushed a session of a project, and one of another
// project, to a Git repository here; computer B syncs sessions with the same repository. And the Pi of this repository,
// whose own code the step uses.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporarySync } from "../../../test/support/temporary.mjs";
import { updateConfig } from "../config.ts";
import { pushSessions } from "../service.ts";
import { folderOf } from "../sessions.ts";

/** The folder of the Pi package of this repository. */
export const PI = dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))));
/** The folder of this extension. */
export const EXTENSION = dirname(dirname(fileURLToPath(import.meta.url)));

const T = (second) => new Date(Date.UTC(2026, 11, 1, 0, 0, second)).toISOString();
export const ID = "01a2c0de-0000-7000-8000-000000000001";
export const OTHER_ID = "01a2c0de-0000-7000-8000-000000000002";
export const BATCH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A session of `cwd` with the user's lines `said`. */
export function session(cwd, said, id = ID) {
  const entries = said.map((line, at) => ({ type: "message", id: `m${at}`, parentId: at ? `m${at - 1}` : null, timestamp: T(at + 1), message: { role: "user", content: [{ type: "text", text: line }], timestamp: Date.parse(T(at + 1)) } }));
  return [{ type: "session", version: 3, id, timestamp: T(0), cwd }, ...entries].map((entry) => `${JSON.stringify(entry)}\n`).join("");
}
export const fileOf = (cwd, id = ID) => `${folderOf(cwd)}/2026-12-01T00-00-00-000Z_${id}.jsonl`;

/** Computer A has pushed a session of the project, and one of another project; computer B syncs with the same repository. */
export async function world() {
  const root = realpathSync(temporarySync("sync-prelaunch-"));
  const url = join(root, "remote.git");
  execFileSync("git", ["init", "--bare", "--quiet", "--initial-branch=main", url]);
  const project = join(root, "project");
  const other = join(root, "other");
  for (const dir of [project, other]) mkdirSync(dir, { recursive: true });
  const computer = (name) => {
    const dir = join(root, name);
    updateConfig(dir, (settings) => ({ ...settings, targets: { home: { type: "git", label: "Home", options: { url, branch: "main" }, joined: [], sessions: true } } }));
    return {
      dir,
      file: (cwd = project, id = ID) => join(dir, "sessions", ...fileOf(cwd, id).split("/")),
      write(cwd, text, id = ID) { const file = this.file(cwd, id); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); },
      batches: () => { const folder = join(dir, "pi-lot-pack/sync/staging/batches"); return existsSync(folder) ? readdirSync(folder) : []; },
    };
  };
  const a = computer("a"), b = computer("b");
  a.write(project, session(project, ["first", "second"]));
  a.write(other, session(other, ["elsewhere"], OTHER_ID), OTHER_ID);
  assert.equal(await pushSessions(a.dir, [folderOf(project), folderOf(other)], { message: "sessions" }), "done");
  return { root, url, project, other, a, b };
}
