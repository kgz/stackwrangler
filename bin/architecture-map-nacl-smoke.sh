#!/usr/bin/env bash
# Pure check: Architecture map NACL ephemeral-port trap (#925) — Describe* →
# reach, first-match rule evaluation, Trace Path return-leg hop, passive audit.
# Does not need LocalEmu (LocalEmu stores NACLs as metadata, no enforcement).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ESBUILD="$ROOT/console/node_modules/.bin/esbuild"
if [[ ! -x "$ESBUILD" ]]; then
	echo "error: missing $ESBUILD — run yarn in console/" >&2
	exit 1
fi

OUT="$(mktemp -d)/architecture-map-nacl-check.cjs"
trap 'rm -rf "$(dirname "$OUT")"' EXIT

"$ESBUILD" \
	"$ROOT/console/scripts/architecture-map-nacl-check.ts" \
	--bundle \
	--platform=node \
	--format=cjs \
	--outfile="$OUT" \
	--define:import.meta.env={} \
	--log-level=warning

STACKWRANGLER_ROOT="$ROOT" node "$OUT"
