#!/usr/bin/env bash
# Pure check: sibling ×N collapse heuristic (#917).
# Synthetic mega-org twins — no LocalEmu. Visual soak: stress seed once stack is up.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
OUT="$(mktemp -d)/architecture-map-collapse-check.mjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-collapse-check.ts" \
	--bundle \
	--platform=node \
	--format=esm \
	--outfile="$OUT" \
	--log-level=warning

node "$OUT"
