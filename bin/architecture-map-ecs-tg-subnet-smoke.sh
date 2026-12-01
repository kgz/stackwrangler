#!/usr/bin/env bash
# Pure check: optional ECS service / TG / subnet nodes + hop preference (#914).
# Does not need LocalEmu — seed visual soak still uses architecture-map-seed.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

node --input-type=module <<'EOF'
import { readFileSync } from 'node:fs'

/** Mirror preferDetailedHops — keep in sync with architectureMapLayout.ts */
function preferDetailedHops(edges, nodes) {
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]))
  const visible = new Set(nodes.map((n) => n.id))

  const albToTg = new Map()
  const tgToEc2 = new Map()
  const tgToAsg = new Map()
  const tgToSvc = new Map()
  const svcToCluster = new Map()

  for (const e of edges) {
    if (!visible.has(e.from) || !visible.has(e.to)) continue
    const fk = kindById.get(e.from)
    const tk = kindById.get(e.to)
    const add = (m, a, b) => {
      const set = m.get(a) ?? new Set()
      set.add(b)
      m.set(a, set)
    }
    if (fk === 'alb' && tk === 'target-group') add(albToTg, e.from, e.to)
    if (fk === 'target-group' && tk === 'ec2') add(tgToEc2, e.from, e.to)
    if (fk === 'target-group' && tk === 'asg') add(tgToAsg, e.from, e.to)
    if (fk === 'target-group' && tk === 'ecs-service') add(tgToSvc, e.from, e.to)
    if (fk === 'ecs-service' && tk === 'ecs-cluster') add(svcToCluster, e.from, e.to)
  }

  return edges.filter((e) => {
    const fk = kindById.get(e.from)
    const tk = kindById.get(e.to)
    if (fk !== 'alb') return true
    if (tk === 'ec2') {
      for (const tgId of albToTg.get(e.from) ?? []) {
        if (tgToEc2.get(tgId)?.has(e.to)) return false
      }
    }
    if (tk === 'asg') {
      for (const tgId of albToTg.get(e.from) ?? []) {
        if (tgToAsg.get(tgId)?.has(e.to)) return false
      }
    }
    if (tk === 'ecs-cluster') {
      for (const tgId of albToTg.get(e.from) ?? []) {
        for (const svcId of tgToSvc.get(tgId) ?? []) {
          if (svcToCluster.get(svcId)?.has(e.to)) return false
        }
      }
    }
    return true
  })
}

const nodesAll = [
  { id: 'alb:1', kind: 'alb' },
  { id: 'tg:1', kind: 'target-group' },
  { id: 'ecs-svc:c/s', kind: 'ecs-service' },
  { id: 'ecs:c', kind: 'ecs-cluster' },
  { id: 'ec2:i', kind: 'ec2' },
]
const edges = [
  { id: 'a-tg', from: 'alb:1', to: 'tg:1', kind: 'traffic', proof: 'listener' },
  { id: 'tg-svc', from: 'tg:1', to: 'ecs-svc:c/s', kind: 'traffic', proof: 'svc' },
  { id: 'svc-c', from: 'ecs-svc:c/s', to: 'ecs:c', kind: 'attach', proof: 'cluster' },
  { id: 'a-c', from: 'alb:1', to: 'ecs:c', kind: 'traffic', proof: 'short-circuit' },
  { id: 'tg-i', from: 'tg:1', to: 'ec2:i', kind: 'traffic', proof: 'register' },
  { id: 'a-i', from: 'alb:1', to: 'ec2:i', kind: 'traffic', proof: 'short-circuit' },
]

function ids(list) {
  return list.map((e) => e.id).sort().join(',')
}

const detailed = preferDetailedHops(edges, nodesAll)
if (ids(detailed) !== 'a-tg,svc-c,tg-i,tg-svc') {
  console.error('toggles-on must drop ALB short-circuits', ids(detailed))
  process.exit(1)
}

const hidden = nodesAll.filter(
  (n) => n.kind !== 'target-group' && n.kind !== 'ecs-service',
)
const scoped = edges.filter(
  (e) => hidden.some((n) => n.id === e.from) && hidden.some((n) => n.id === e.to),
)
const collapsed = preferDetailedHops(scoped, hidden)
if (ids(collapsed) !== 'a-c,a-i') {
  console.error('toggles-off must keep ALB short-circuits', ids(collapsed))
  process.exit(1)
}

const topo = readFileSync('console/src/lib/topology.ts', 'utf8')
for (const need of [
  "| 'ecs-service'",
  "| 'target-group'",
  "| 'subnet'",
  'OPTIONAL_ARCH_KINDS',
  'kind: \'ecs-service\'',
  'kind: \'target-group\'',
  'kind: \'subnet\'',
]) {
  if (!topo.includes(need)) {
    console.error('topology.ts missing', need)
    process.exit(1)
  }
}

const layout = readFileSync('console/src/lib/architectureMapLayout.ts', 'utf8')
for (const need of [
  "n.kind === 'ecs-service'",
  "n.kind === 'target-group'",
  "n.kind === 'subnet'",
  'export function preferDetailedHops',
]) {
  if (!layout.includes(need)) {
    console.error('architectureMapLayout.ts missing', need)
    process.exit(1)
  }
}

const page = readFileSync('console/src/pages/ArchitectureMapPage.tsx', 'utf8')
for (const need of [
  'showEcsServices',
  'showTargetGroups',
  'showSubnets',
  'arch-show-ecs-services',
  'arch-show-target-groups',
  'arch-show-subnets',
  'preferDetailedHops',
  "case 'ecs-service':",
  "case 'target-group':",
  "case 'subnet':",
]) {
  if (!page.includes(need)) {
    console.error('ArchitectureMapPage.tsx missing', need)
    process.exit(1)
  }
}

console.log('ok architecture-map ecs/tg/subnet optional layers (#914)')
EOF
