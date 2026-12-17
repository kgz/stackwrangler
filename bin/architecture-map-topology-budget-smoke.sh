#!/usr/bin/env bash
# Assert server-side topology snapshot stays within console latency budget (#913).
# Ideal ≤250ms p50 / hard ≤500ms p95 on platform seed (or current LocalEmu account).
# Needs a live LocalEmu: parks (exit 0 + note) when it is down, so a green run
# without a stack proves nothing. Not in CI.
# Also checks GET/HEAD/POST /_awsl/topology over HTTP when a console dev server
# answers at ${CONSOLE_URL:-http://127.0.0.1:3000}; skipped with a note otherwise.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

IDEAL_MS="${TOPOLOGY_BUDGET_IDEAL_MS:-250}"
HARD_MS="${TOPOLOGY_BUDGET_HARD_MS:-500}"
SAMPLES="${TOPOLOGY_BUDGET_SAMPLES:-7}"
IAM="${STACKWRANGLER_LOCALEMU_ENDPOINT:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
TMPDIR_RUN="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_RUN"' EXIT

if ! curl -sf --max-time 2 "${IAM}/_localstack/health" >/dev/null 2>&1 \
	&& ! curl -sf --max-time 2 "${IAM}/_localemu/health" >/dev/null 2>&1 \
	&& ! curl -sf --max-time 2 "${IAM}/" >/dev/null 2>&1; then
	echo "park: LocalEmu not reachable at ${IAM} — leave ./bin/architecture-map-topology-budget-smoke.sh for a live stack"
	exit 0
fi

# Warm + timed samples via Vite SSR (same path as GET /_awsl/topology assembly).
cd "$ROOT/console"
if [[ ! -d node_modules ]]; then
	yarn install --frozen-lockfile >&2
fi

VITE_IAM_PROXY_TARGET="$IAM" SAMPLES="$SAMPLES" TMPDIR_RUN="$TMPDIR_RUN" node --input-type=module <<'EOF'
import { createServer } from 'vite'
import { writeFileSync } from 'node:fs'

const samples = Number(process.env.SAMPLES || 7)
const iam = process.env.VITE_IAM_PROXY_TARGET || 'http://127.0.0.1:4566'
const outDir = process.env.TMPDIR_RUN || '/tmp'

const server = await createServer({
  configFile: 'vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
  define: {
    'import.meta.env.VITE_IAM_PROXY_TARGET': JSON.stringify(iam),
  },
})

const times = []
try {
  const mod = await server.ssrLoadModule('/src/lib/topology.ts')
  if (typeof mod.fetchAccountTopology !== 'function') {
    throw new Error('fetchAccountTopology missing')
  }
  // Warm (discard)
  await mod.fetchAccountTopology({ force: true })
  for (let i = 0; i < samples; i += 1) {
    const t0 = performance.now()
    const topo = await mod.fetchAccountTopology({ force: true })
    const wall = Math.round(performance.now() - t0)
    const reported =
      topo && typeof topo === 'object' && 'fetchMs' in topo && typeof topo.fetchMs === 'number'
        ? topo.fetchMs
        : wall
    // Budget is console-visible wall for one snapshot assembly.
    times.push(Math.max(wall, reported))
    if (!topo || typeof topo !== 'object' || !('nodes' in topo) || !Array.isArray(topo.nodes)) {
      throw new Error('snapshot missing nodes')
    }
    if (topo.nodes.length < 1) {
      console.error('warn: empty topology (seed platform for a realistic budget check)')
    }
  }
} finally {
  await server.close()
}

times.sort((a, b) => a - b)
writeFileSync(`${outDir}/times.json`, JSON.stringify(times))
const p50 = times[Math.floor((times.length - 1) * 0.5)]
const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)]
writeFileSync(
  `${outDir}/summary.json`,
  JSON.stringify({ times, p50, p95, samples: times.length }),
)
console.log(JSON.stringify({ times, p50, p95 }))
EOF

SUMMARY="$(cat "$TMPDIR_RUN/summary.json")"
P50="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["p50"])' <<<"$SUMMARY")"
P95="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["p95"])' <<<"$SUMMARY")"
TIMES="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["times"])' <<<"$SUMMARY")"

echo "topology snapshot samples=${SAMPLES} times_ms=${TIMES} p50=${P50} p95=${P95} (ideal≤${IDEAL_MS} hard≤${HARD_MS})"

fail=0
if (( P50 > IDEAL_MS )); then
	echo "FAIL: p50 ${P50}ms > ideal ${IDEAL_MS}ms" >&2
	fail=1
fi
if (( P95 > HARD_MS )); then
	echo "FAIL: p95 ${P95}ms > hard ${HARD_MS}ms" >&2
	fail=1
fi
if (( fail )); then
	exit 1
fi
echo "ok architecture-map topology budget (server snapshot ≤${IDEAL_MS}ms p50 / ≤${HARD_MS}ms p95)"

CONSOLE_URL="${CONSOLE_URL:-http://127.0.0.1:3000}"
if curl -s -o /dev/null --max-time 2 "${CONSOLE_URL%/}/"; then
	CONSOLE_URL="$CONSOLE_URL" node --experimental-strip-types "$ROOT/console/scripts/architecture-map-topology-http-check.ts"
else
	echo "skip: no console dev server at ${CONSOLE_URL} — GET /_awsl/topology HTTP check not run (start the console, or set CONSOLE_URL)"
fi
