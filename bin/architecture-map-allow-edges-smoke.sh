#!/usr/bin/env bash
# Pure check: IAM Allow edges stay hidden until focus / show-all (#916).
# Does not need LocalEmu — mega-org seed is still the visual soak once stack is up.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

node --input-type=module <<'EOF'
import { readFileSync } from 'node:fs'

/** Mirror of console/src/lib/architectureMapAllowEdges.ts — keep in sync. */
function isAllowEdge(edge) {
  return edge.kind === 'allow' || edge.proof.includes('IAM Allow')
}

function filterEdgesForAllowDisplay(edges, opts) {
  if (opts.showAllAllowEdges) return edges
  if (opts.focusIds.size === 0) {
    return edges.filter((e) => !isAllowEdge(e))
  }
  return edges.filter((e) => {
    if (!isAllowEdge(e)) return true
    return opts.focusIds.has(e.from) || opts.focusIds.has(e.to)
  })
}

const edges = [
  { id: 'i1', from: 'ecs', to: 'role', kind: 'identity', proof: 'task role' },
  { id: 'a1', from: 'role', to: 's3', kind: 'allow', proof: 'IAM Allow s3:*' },
  { id: 'a2', from: 'role', to: 'sqs', kind: 'allow', proof: 'IAM Allow sqs:*' },
  { id: 'a3', from: 'other', to: 's3', kind: 'allow', proof: 'IAM Allow' },
  { id: 't1', from: 'alb', to: 'ecs', kind: 'traffic', proof: 'TG' },
]

function ids(list) {
  return list.map((e) => e.id).sort().join(',')
}

const none = filterEdgesForAllowDisplay(edges, {
  showAllAllowEdges: false,
  focusIds: new Set(),
})
if (ids(none) !== 'i1,t1') {
  console.error('default must hide Allows, keep identity+traffic', ids(none))
  process.exit(1)
}

const roleFocus = filterEdgesForAllowDisplay(edges, {
  showAllAllowEdges: false,
  focusIds: new Set(['role']),
})
if (ids(roleFocus) !== 'a1,a2,i1,t1') {
  console.error('role focus reveals only its Allows', ids(roleFocus))
  process.exit(1)
}

const s3Focus = filterEdgesForAllowDisplay(edges, {
  showAllAllowEdges: false,
  focusIds: new Set(['s3']),
})
if (ids(s3Focus) !== 'a1,a3,i1,t1') {
  console.error('target focus reveals inbound Allows', ids(s3Focus))
  process.exit(1)
}

const all = filterEdgesForAllowDisplay(edges, {
  showAllAllowEdges: true,
  focusIds: new Set(),
})
if (ids(all) !== ids(edges)) {
  console.error('show-all must pass every edge', ids(all))
  process.exit(1)
}

const src = readFileSync('console/src/lib/architectureMapAllowEdges.ts', 'utf8')
for (const need of [
  'export function isAllowEdge',
  'export function filterEdgesForAllowDisplay',
  'showAllAllowEdges',
  'focusIds',
]) {
  if (!src.includes(need)) {
    console.error('architectureMapAllowEdges.ts missing', need)
    process.exit(1)
  }
}

const page = readFileSync('console/src/pages/ArchitectureMapPage.tsx', 'utf8')
for (const need of [
  'filterEdgesForAllowDisplay',
  'showAllAllowEdges',
  'arch-show-all-allows',
  'Show all IAM edges',
  'onHover',
  'setHoverId',
]) {
  if (!page.includes(need)) {
    console.error('ArchitectureMapPage.tsx missing', need)
    process.exit(1)
  }
}

const connectors = readFileSync(
  'console/src/pages/ArchitectureMapConnectors.tsx',
  'utf8',
)
if (!connectors.includes('showAllAllowEdges')) {
  console.error('ArchitectureMapConnectors.tsx missing showAllAllowEdges')
  process.exit(1)
}

console.log('ok architecture-map allow-edge hide-until-focus (#916)')
EOF
