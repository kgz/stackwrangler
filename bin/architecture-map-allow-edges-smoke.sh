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

// Selection + hover: page passes focus-filtered Allows; connectors must keep
// them even when outside flowEdgeIds (dim via !active), not only show-all.
function connectorKeepsEdge(edge, selectedId, activeEdgeIds) {
  const active = !selectedId || activeEdgeIds.has(edge.id)
  if (selectedId && !active && !isAllowEdge(edge)) return false
  return true
}
const selectedId = 'ecs'
const flowEdgeIds = new Set(['i1', 't1']) // selection flow — no Allows
const hoverFocus = filterEdgesForAllowDisplay(edges, {
  showAllAllowEdges: false,
  focusIds: new Set([selectedId, 'role']), // hover role while ecs selected
})
const drawn = hoverFocus.filter((e) =>
  connectorKeepsEdge(e, selectedId, flowEdgeIds),
)
if (!drawn.some((e) => e.id === 'a1') || !drawn.some((e) => e.id === 'a2')) {
  console.error(
    'hover Allow reveal must survive selection flow filter',
    ids(drawn),
  )
  process.exit(1)
}
if (drawn.some((e) => e.id === 'a3')) {
  console.error('must not draw unrelated Allows under hover focus', ids(drawn))
  process.exit(1)
}
const dimAllow = drawn.find((e) => e.id === 'a1')
if (!dimAllow || connectorKeepsEdge(dimAllow, selectedId, flowEdgeIds) !== true) {
  console.error('focused Allow must be kept (caller dims via active=false)')
  process.exit(1)
}
if (flowEdgeIds.has('a1')) {
  console.error('test fixture broken: a1 should be outside flow')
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
  'allowFocusIds',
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
// Must keep focus-filtered Allows under selection (not only showAllAllowEdges).
if (!/!isAllowEdge\(edge\)/.test(connectors)) {
  console.error(
    'ArchitectureMapConnectors.tsx must keep inactive Allow edges (!isAllowEdge skip)',
  )
  process.exit(1)
}
if (
  /showAllAllowEdges\s*&&\s*isAllowEdge/.test(connectors) ||
  /showAllAllowEdges\s*\?\s*/.test(connectors)
) {
  console.error(
    'ArchitectureMapConnectors must not gate Allow keep on showAllAllowEdges only',
  )
  process.exit(1)
}

console.log('ok architecture-map allow-edge hide-until-focus (#916)')
EOF
