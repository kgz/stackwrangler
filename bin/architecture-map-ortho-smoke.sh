#!/usr/bin/env bash
# Obstacle-aware ortho + ribbon fan contracts (#950). No LocalEmu.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
node --experimental-strip-types console/scripts/architecture-map-ortho-check.ts
node --experimental-strip-types console/scripts/architecture-map-fan-check.ts
node --experimental-strip-types console/scripts/architecture-map-visual-contracts-check.ts
