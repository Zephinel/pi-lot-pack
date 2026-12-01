// The Node contract follows Pi: one range in package.json and the lock, no install-time check.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NODE_ENGINE_RANGE, checkNodeVersion } from "../scripts/check_node_version.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(path.join(packageRoot, name), "utf8");

test("package metadata, the lock and the checked-in Node pin agree with the guard", () => {
  const packageJson = JSON.parse(read("package.json"));
  const packageLock = JSON.parse(read("package-lock.json"));
  assert.equal(packageJson.engines?.node, NODE_ENGINE_RANGE);
  assert.equal(packageLock.packages?.[""]?.engines?.node, NODE_ENGINE_RANGE);
  assert.equal(packageJson.scripts?.preinstall, undefined);
  assert.equal(packageJson.scripts?.pretest, "npm run check:node");
  assert.equal(checkNodeVersion(read(".node-version").trim()).ok, true);
});

test("Node version guard accepts Pi's range and nothing older", () => {
  assert.equal(checkNodeVersion("22.19.0").ok, true);
  assert.equal(checkNodeVersion("v24.18.0").ok, true);
  assert.equal(checkNodeVersion("25.0.0").ok, true);
  assert.equal(checkNodeVersion("22.18.0").ok, false);
  assert.equal(checkNodeVersion("20.19.0").ok, false);
  assert.equal(checkNodeVersion("not-a-version").ok, false);
});
