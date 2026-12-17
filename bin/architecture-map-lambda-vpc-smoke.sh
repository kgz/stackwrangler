#!/usr/bin/env bash
# Pure check: Architecture map Lambda in VPC (#927) — ListFunctions VpcConfig +
# subnet / route-table / endpoint graph → no-NAT-no-endpoint and subnet-capacity
# badges with remediation copy, Trace Path Lambda → S3 / SQS hop.
# Does not need LocalEmu (LocalEmu stores VpcConfig, does not enforce it; see docs).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-lambda-vpc-check.cjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-lambda-vpc-check.ts" \
	--bundle \
	--platform=node \
	--format=cjs \
	--outfile="$OUT" \
	--define:import.meta.env={} \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
