#!/usr/bin/env bash
# Pure check: Architecture map VPC endpoint traps (#926) — DescribeVpcEndpoints /
# DescribeRouteTables → reach, private DNS / endpoint SG / gateway RTB verdicts,
# Trace Path compute → S3 / SQS hop, passive audit.
# Does not need LocalEmu (LocalEmu stores endpoint SGs as metadata; see docs).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-vpce-check.cjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-vpce-check.ts" \
	--bundle \
	--platform=node \
	--format=cjs \
	--outfile="$OUT" \
	--define:import.meta.env={} \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
