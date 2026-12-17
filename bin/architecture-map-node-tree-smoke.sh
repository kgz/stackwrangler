#!/usr/bin/env bash
# Pure check: Architecture map sidebar node tree grouping + filter sync (#920).
# Does not need LocalEmu — mega-org / tenant filter soak still uses live seed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-node-tree-check.mjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-node-tree-check.ts" \
	--bundle \
	--platform=node \
	--format=esm \
	--outfile="$OUT" \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
