#!/usr/bin/env bash
# Pure check: isAccountTopology shape guard + /_awsl/topology method handling (#913).
# Fake Vite server — no LocalEmu, no browser.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

node --experimental-strip-types console/scripts/architecture-map-topology-guard-check.ts
