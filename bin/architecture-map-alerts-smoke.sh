#!/usr/bin/env bash
# Pure check: attachNodeAlerts / summarizeAlerts against a seed-shaped topology
# (Prowler fixture + IAM Action:* heuristics). No LocalEmu.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-alerts-check.mjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-alerts-check.ts" \
	--bundle \
	--platform=node \
	--format=esm \
	--outfile="$OUT" \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
