#!/usr/bin/env bash
# Dump architecture-map topology IR assembled server-side (#913).
# Prefers live console GET /_awsl/topology; else spins a short-lived Vite SSR
# load against LocalEmu (no browser fan-out).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

CONSOLE_URL="${STACKWRANGLER_CONSOLE_URL:-${AWSBOX_CONSOLE_URL:-http://127.0.0.1:3000}}"
OUT="${1:-}"
IAM="${STACKWRANGLER_LOCALEMU_ENDPOINT:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"

dump_via_console() {
	local url="${CONSOLE_URL%/}/_awsl/topology"
	if ! curl -sf --max-time 30 -o /tmp/sw-topo-snap.json "$url"; then
		return 1
	fi
	if ! python3 -c 'import json,sys; d=json.load(open("/tmp/sw-topo-snap.json")); assert isinstance(d.get("nodes"), list) and isinstance(d.get("edges"), list)' 2>/dev/null; then
		return 1
	fi
	if [[ -n "$OUT" ]]; then
		cp /tmp/sw-topo-snap.json "$OUT"
		echo "wrote $OUT" >&2
	else
		cat /tmp/sw-topo-snap.json
	fi
	return 0
}

dump_via_vite() {
	cd "$ROOT/console"
	if [[ ! -d node_modules ]]; then
		echo "architecture-map-topology-snapshot: yarn install in console/" >&2
		yarn install --frozen-lockfile >&2
	fi
	TOPOLOGY_OUT="${OUT}" VITE_IAM_PROXY_TARGET="$IAM" node --input-type=module <<'EOF'
import { createServer } from 'vite'
import { writeFileSync } from 'node:fs'

const outPath = process.env.TOPOLOGY_OUT || ''
const iam = process.env.VITE_IAM_PROXY_TARGET || 'http://127.0.0.1:4566'

const server = await createServer({
  configFile: 'vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
  define: {
    'import.meta.env.VITE_IAM_PROXY_TARGET': JSON.stringify(iam),
  },
})

try {
  const mod = await server.ssrLoadModule('/src/lib/topology.ts')
  if (typeof mod.fetchAccountTopology !== 'function') {
    throw new Error('fetchAccountTopology missing')
  }
  const topo = await mod.fetchAccountTopology({ force: true })
  const body = { ...topo, source: 'server-snapshot' }
  const json = JSON.stringify(body, null, 2)
  if (outPath) {
    writeFileSync(outPath, json + '\n')
    console.error(`wrote ${outPath}`)
  } else {
    process.stdout.write(json + '\n')
  }
  const nodes = Array.isArray(body.nodes) ? body.nodes.length : 0
  const edges = Array.isArray(body.edges) ? body.edges.length : 0
  console.error(
    `ok topology snapshot source=${body.source} fetchMs=${body.fetchMs} nodes=${nodes} edges=${edges}`,
  )
} finally {
  await server.close()
}
EOF
}

if dump_via_console 2>/dev/null; then
	echo "ok topology snapshot via ${CONSOLE_URL%/}/_awsl/topology" >&2
	exit 0
fi

echo "console snapshot unavailable at ${CONSOLE_URL} — using Vite SSR dump vs ${IAM}" >&2
dump_via_vite
