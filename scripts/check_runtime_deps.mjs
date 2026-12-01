#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(scriptDir, "..");
const packageJsonPath = path.join(packageRoot, "package.json");
const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));

const keysOf = (value) =>
  value && typeof value === "object" ? Object.keys(value).sort() : [];

const dependencies = keysOf(packageJson.dependencies);
const devDependencies = keysOf(packageJson.devDependencies);
const peerDependencies = keysOf(packageJson.peerDependencies);
const peerDependenciesMeta = packageJson.peerDependenciesMeta ?? {};

// By the installed package, not `require.resolve`: a package with ESM-only exports has no entry point for it.
const resolvesFromPackageRoot = (name) =>
  existsSync(path.join(packageRoot, "node_modules", name, "package.json"));

// Host-provided peers repeated in devDependencies exist so that `npm run bootstrap`
// yields an environment the repository's own tests and typecheck can load. Only
// packages with a resolvable entry point are checked; type-only packages such as
// @types/node have no entry point and cannot be probed this way.
const localPeers = peerDependencies.filter((name) =>
  devDependencies.includes(name),
);

const missingDependencies = dependencies.filter(
  (name) => !resolvesFromPackageRoot(name),
);
const missingLocalPeers = localPeers.filter(
  (name) => !resolvesFromPackageRoot(name),
);
// A non-optional root peer makes npm auto-install that host package and resolve its
// whole transitive tree into package-lock.json, even with --package-lock-only.
const nonOptionalPeers = peerDependencies.filter(
  (name) => peerDependenciesMeta[name]?.optional !== true,
);

const missing = [...missingDependencies, ...missingLocalPeers];

if (missing.length > 0) {
  if (missingDependencies.length > 0) {
    console.error("Missing runtime dependencies for pi-lot-pack:");
    for (const name of missingDependencies) {
      console.error(`  - ${name}`);
    }
    console.error("");
  }
  if (missingLocalPeers.length > 0) {
    console.error(
      "Missing locally installed host peers for pi-lot-pack (declared in devDependencies):",
    );
    for (const name of missingLocalPeers) {
      console.error(`  - ${name}`);
    }
    console.error("");
  }
  console.error("Run this from the checkout:");
  console.error("  npm run bootstrap");
}

if (nonOptionalPeers.length > 0) {
  if (missing.length > 0) {
    console.error("");
  }
  console.error(
    "Pi host peers must set peerDependenciesMeta.<name>.optional = true:",
  );
  for (const name of nonOptionalPeers) {
    console.error(`  - ${name}`);
  }
  console.error("");
  console.error(
    "Those peers are provided by the Pi host and must not be auto-installed.",
  );
}

if (missing.length > 0 || nonOptionalPeers.length > 0) {
  process.exit(1);
}

console.log(
  `runtime dependencies ok (${dependencies.length}); ` +
    `optional host peers ok (${peerDependencies.length}); ` +
    `local host peers ok (${localPeers.length})`,
);
