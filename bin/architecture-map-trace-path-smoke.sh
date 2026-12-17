#!/usr/bin/env bash
# Pure check: Architecture map Trace Path hop walk + ALB/NLB hairpin (#921 / #922)
# + ALB/target SG mismatch + cross-zone empty AZ (#923)
# + fake-public subnet / private NAT blackhole (#924).
# Does not need LocalEmu — live soak uses architecture-map-trace-path-seed.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-trace-path-check.mjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-trace-path-check.ts" \
	--bundle \
	--platform=node \
	--format=esm \
	--outfile="$OUT" \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
