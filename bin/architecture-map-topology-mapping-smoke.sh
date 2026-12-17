#!/usr/bin/env bash
# Pure check: Architecture map topology.ts Describe* mapping (#921-#924, #930)
# Does not need LocalEmu — live soak uses architecture-map-trace-path-seed.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-topology-mapping-check.cjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-topology-mapping-check.ts" \
	--bundle \
	--platform=node \
	--format=cjs \
	--outfile="$OUT" \
	--define:import.meta.env={} \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
