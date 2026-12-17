#!/usr/bin/env bash
# Pure check: draft intent spec — parser, baseline mapping and a real HTTP
# round-trip (PUT fixture → GET → DELETE) against GET/PUT/DELETE /api/draft/spec (#932).
# Fixture topology, no LocalEmu, no browser, no AWS.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

node --experimental-strip-types console/scripts/architecture-map-draft-spec-check.ts
