#!/usr/bin/env bash
# Headless ELK layout matrix across architecture-map seed shapes (#912).
# Asserts non-overlap, VPC hull containment, stable position fingerprint.
# Does not need LocalEmu — synthetic fixture graphs only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules/elkjs ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

# Node 22+ strip-types loads the real layout module (elkjs) without a bundler.
node --experimental-strip-types console/scripts/architecture-map-layout-matrix.ts
