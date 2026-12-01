#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PACKAGE_ROOT"

echo "=== checking Node.js toolchain ==="
node scripts/check_node_version.mjs

echo
echo "=== installing pi-lot-pack dependencies ==="
if [ -n "${NPM_CONFIG_CACHE:-}" ]; then
  echo "  npm cache: $NPM_CONFIG_CACHE"
fi
npm ci

echo
echo "=== checking runtime dependencies ==="
npm run check:runtime-deps
