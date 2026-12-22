// Tests never reach the user's own Pi agent folder or home folder, nor the network through Pi: every test command loads test/support/own-agent-dir.mjs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

import { readsSource } from "./support/mutation.mjs";

test("this test process has an agent folder of its own, and Pi's code uses it", () => {
  const own = process.env.PI_CODING_AGENT_DIR;
  assert.ok(own, "PI_CODING_AGENT_DIR is set: run the tests with --import ./test/support/own-agent-dir.mjs");
  assert.notEqual(own, join(userInfo().homedir, ".pi", "agent"));
  assert.ok(own.includes("agent-dir-"), own);
  assert.equal(getAgentDir(), own);
});

test("this test process has a home folder of its own, and os.homedir() gives it", () => {
  const own = process.env.HOME;
  assert.ok(own?.includes("home-"), own);
  assert.notEqual(own, userInfo().homedir, "not the user's own home folder");
  assert.equal(homedir(), own);
});

test("this test process keeps Pi offline: no tool download, no model list refresh", () => {
  assert.equal(process.env.PI_OFFLINE, "1");
});

test("every test command loads it", { skip: readsSource }, () => {
  const scripts = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts;
  for (const name of ["test", "test:permissions", "test:dialogs"]) assert.match(scripts[name], /--import \.\/test\/support\/own-agent-dir\.mjs/, name);
  assert.match(readFileSync(new URL("../stryker.config.mjs", import.meta.url), "utf8"), /"\.\/test\/support\/own-agent-dir\.mjs"/);
});

test("no extension builds Pi's folder from the home folder: each goes through Pi's getAgentDir()", { skip: readsSource }, () => {
  const root = new URL("../extensions/", import.meta.url);
  const found = [];
  for (const entry of readdirSync(root, { recursive: true })) {
    if (!entry.endsWith(".ts") || entry.split("/").includes("test")) continue;
    readFileSync(new URL(entry, root), "utf8").split("\n").forEach((line, index) => {
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
      if (/["'`]\.pi["'`/]|\.pi\/agent/.test(line)) found.push(`extensions/${entry}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, [], "use packageFolder() from extensions/shared/folder.ts");
});
