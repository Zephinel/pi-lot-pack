import path from "node:path";
import { fileURLToPath } from "node:url";

export const NODE_MINIMUM = [22, 19];
export const NODE_ENGINE_RANGE = ">=22.19.0";

export function checkNodeVersion(version) {
  const normalized = String(version ?? "").trim().replace(/^v/u, "");
  const match = /^(\d+)(?:\.(\d+))?(?:\.\d+)?(?:[-+].*)?$/u.exec(normalized);
  const major = match ? Number.parseInt(match[1], 10) : undefined;
  const minor = match ? Number.parseInt(match[2] ?? "0", 10) : undefined;
  return {
    major,
    normalized,
    ok: major !== undefined && (major > NODE_MINIMUM[0] || (major === NODE_MINIMUM[0] && minor >= NODE_MINIMUM[1])),
  };
}

export function assertSupportedNodeVersion(version = process.version) {
  const result = checkNodeVersion(version);
  if (result.ok) return result;

  const actual = result.normalized || String(version ?? "unknown");
  throw new Error(
    `Unsupported Node.js ${actual}. pi-lot-pack requires ${NODE_ENGINE_RANGE}; ` +
      "use the version pinned in .node-version.",
  );
}

const isDirectRun = process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  try {
    const result = assertSupportedNodeVersion();
    process.stdout.write(
      `Node.js ${result.normalized} satisfies ${NODE_ENGINE_RANGE}.\n`,
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
