#!/usr/bin/env bash
# Pure check: Architecture map VPC DNS flags + resource-policy deny (#929) —
# DescribeVpcAttribute / DescribeVpcEndpoints / bucket + queue policy → reach,
# evaluator request context, per-path verdicts, DNS badges, Trace Path
# network-blocked vs policy-blocked hop.
# Does not need LocalEmu: policy answers are replayed from the fixture (recorded
# from the LocalEmu IAM evaluator). See docs/architecture-map-org.md.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-policy-deny-check.cjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-policy-deny-check.ts" \
	--bundle \
	--platform=node \
	--format=cjs \
	--outfile="$OUT" \
	--define:import.meta.env={} \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
