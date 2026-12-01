#!/usr/bin/env bash
# Pure check: IAM Allow edges always draw; idle 80%; focus / Full IAM emphasize (#916).
# Does not need LocalEmu — mega-org seed is still the visual soak once stack is up.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

node --experimental-strip-types console/scripts/architecture-map-allow-edges-check.ts
