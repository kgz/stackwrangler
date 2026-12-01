/**
 * Pure unit for bin/architecture-map-allow-edges-smoke.sh (#916).
 * Yellow Allows always draw; idle = 80% CSS; focus / Full IAM = emphasized.
 */
import { readFileSync } from 'node:fs'
import {
  filterEdgesForAllowDisplay,
  isAllowEdge,
  isAllowEdgeEmphasized,
} from '../src/lib/architectureMapAllowEdges.ts'
import type { ArchEdge } from '../src/lib/topology.ts'

const edges: ArchEdge[] = [
  { id: 'i1', from: 'ecs', to: 'role', kind: 'identity', proof: 'task role' },
  { id: 'a1', from: 'role', to: 's3', kind: 'allow', proof: 'IAM Allow s3:*' },
  { id: 'a2', from: 'role', to: 'sqs', kind: 'allow', proof: 'IAM Allow sqs:*' },
  { id: 'a3', from: 'other', to: 's3', kind: 'allow', proof: 'IAM Allow' },
  { id: 't1', from: 'alb', to: 'ecs', kind: 'traffic', proof: 'TG' },
]

function ids(list: ArchEdge[]): string {
  return list
    .map((e) => e.id)
    .sort()
    .join(',')
}

const drawn = filterEdgesForAllowDisplay(edges, {
  showAllAllowEdges: false,
  focusIds: new Set(),
})
if (ids(drawn) !== ids(edges)) {
  console.error('Allows must always stay in the draw list', ids(drawn))
  process.exit(1)
}

const idle = edges.filter((e) => isAllowEdge(e))
for (const e of idle) {
  if (
    isAllowEdgeEmphasized(e, {
      showAllAllowEdges: false,
      focusIds: new Set(),
    })
  ) {
    console.error('idle Allow must not be emphasized', e.id)
    process.exit(1)
  }
}

const roleFocus = new Set(['role'])
for (const id of ['a1', 'a2'] as const) {
  const e = edges.find((x) => x.id === id)
  if (
    !e ||
    !isAllowEdgeEmphasized(e, {
      showAllAllowEdges: false,
      focusIds: roleFocus,
    })
  ) {
    console.error('role focus must emphasize its Allows', id)
    process.exit(1)
  }
}
const a3 = edges.find((e) => e.id === 'a3')
if (
  !a3 ||
  isAllowEdgeEmphasized(a3, {
    showAllAllowEdges: false,
    focusIds: roleFocus,
  })
) {
  console.error('role focus must not emphasize unrelated Allows')
  process.exit(1)
}

for (const e of idle) {
  if (
    !isAllowEdgeEmphasized(e, {
      showAllAllowEdges: true,
      focusIds: new Set(),
    })
  ) {
    console.error('show-all must emphasize every Allow', e.id)
    process.exit(1)
  }
}

const src = readFileSync('console/src/lib/architectureMapAllowEdges.ts', 'utf8')
for (const need of [
  'export function isAllowEdge',
  'export function filterEdgesForAllowDisplay',
  'export function isAllowEdgeEmphasized',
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
  'allowFocusIds',
  'opacity: 0.8',
]) {
  if (!page.includes(need) && need !== 'opacity: 0.8') {
    console.error('ArchitectureMapPage.tsx missing', need)
    process.exit(1)
  }
}

const css = readFileSync('console/src/pages/ArchitectureMapPage.css', 'utf8')
if (!/\.arch-conn-allow\s*\{[^}]*opacity:\s*0\.8/s.test(css)) {
  console.error('ArchitectureMapPage.css must set .arch-conn-allow opacity 0.8')
  process.exit(1)
}

const connectors = readFileSync(
  'console/src/pages/ArchitectureMapConnectors.tsx',
  'utf8',
)
if (!connectors.includes('isAllowEdgeEmphasized')) {
  console.error('ArchitectureMapConnectors must use isAllowEdgeEmphasized')
  process.exit(1)
}
if (!/!isAllowEdge\(edge\)/.test(connectors)) {
  console.error(
    'ArchitectureMapConnectors.tsx must keep inactive Allow edges (!isAllowEdge skip)',
  )
  process.exit(1)
}

console.log('ok architecture-map allow-edge always-on 80% (#916)')
