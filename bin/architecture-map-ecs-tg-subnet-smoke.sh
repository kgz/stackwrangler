#!/usr/bin/env bash
# Pure check: optional ECS service / TG / subnet nodes + hop preference (#914).
# Hop preference + buildNodes/buildEdges/toggle filters on a fixture (Vite SSR) — no LocalEmu.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d console/node_modules ]]; then
	echo "console deps missing — yarn install in console/" >&2
	( cd console && yarn install --frozen-lockfile )
fi

node --experimental-strip-types console/scripts/architecture-map-ecs-tg-subnet-check.ts
