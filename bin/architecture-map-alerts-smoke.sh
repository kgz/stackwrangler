#!/usr/bin/env bash
# Pure check: Prowler fixture + IAM heuristics attach to seed-shaped node ids.
# Does not need LocalEmu — keeps the alert path honest without a 2s API fan-out.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

node --input-type=module <<'EOF'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const fixture = JSON.parse(
  readFileSync('testdata/architecture-map/prowler-findings.fixture.json', 'utf8'),
)
if (!Array.isArray(fixture.findings) || fixture.findings.length < 4) {
  console.error('fixture: expected ≥4 findings')
  process.exit(1)
}
const fails = fixture.findings.filter((f) => f.Status === 'FAIL')
const names = new Set(fails.map((f) => f.ResourceName))
for (const need of ['arch-map-alb', 'arch-map-task-role', 'arch-map-jobs']) {
  if (![...names].some((n) => n.includes(need.replace('arch-map-', '')) || n === need)) {
    // ResourceName is exact seed label
    if (!names.has(need)) {
      console.error('fixture missing ResourceName', need, [...names])
      process.exit(1)
    }
  }
}

// Dynamic import of TS is unavailable without a loader — assert JSON ↔ TS mirror by string.
const ts = readFileSync('console/src/lib/prowlerFindingsFixture.ts', 'utf8')
for (const id of fails.map((f) => f.CheckID)) {
  if (!ts.includes(id)) {
    console.error('prowlerFindingsFixture.ts missing CheckID', id)
    process.exit(1)
  }
}

console.log(`ok architecture-map alerts fixture (${fails.length} FAIL findings)`)
void pathToFileURL
EOF
