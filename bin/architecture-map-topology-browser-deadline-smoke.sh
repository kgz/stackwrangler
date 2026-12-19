#!/usr/bin/env bash
# Pure check: browser /aws-iam fan-out fallback is bounded when /_awsl/topology 502s (#1000).
# Vite SSR + stubbed window/fetch + node:net fake LocalEmu — no LocalEmu, no browser.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

node --experimental-strip-types console/scripts/architecture-map-topology-browser-deadline-check.ts
