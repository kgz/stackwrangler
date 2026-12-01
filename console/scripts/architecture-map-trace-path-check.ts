/**
 * Pure unit for bin/architecture-map-trace-path-smoke.sh — Trace Path hop walk
 * + hairpin lab fixture (#921). Bundled with esbuild (no LocalEmu).
 */
import {
  detectHairpinLabHook,
  hairpinLabFixture,
  traceArchitecturePath,
} from '../src/lib/architectureMapTracePath'
import type { ArchEdge, ArchNode } from '../src/lib/topology'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

function node(
  partial: Pick<ArchNode, 'id' | 'kind' | 'layer' | 'label'> &
    Partial<ArchNode>,
): ArchNode {
  return { meta: [], ...partial }
}

const happyNodes: ArchNode[] = [
  node({ id: 'users', kind: 'users', layer: 'edge', label: 'Internet' }),
  node({
    id: 'r53:z1',
    kind: 'route53',
    layer: 'edge',
    label: 'app.test',
  }),
  node({
    id: 'alb:web',
    kind: 'alb',
    layer: 'networking',
    label: 'web-alb',
  }),
  node({
    id: 'ecs:web',
    kind: 'ecs-cluster',
    layer: 'compute',
    label: 'web',
  }),
]
const happyEdges: ArchEdge[] = [
  {
    id: 't:users>r53',
    from: 'users',
    to: 'r53:z1',
    kind: 'traffic',
    proof: 'Public DNS',
  },
  {
    id: 't:r53>alb',
    from: 'r53:z1',
    to: 'alb:web',
    kind: 'traffic',
    proof: 'Alias A → ALB',
  },
  {
    id: 't:alb>ecs',
    from: 'alb:web',
    to: 'ecs:web',
    kind: 'traffic',
    proof: 'TG registers ECS',
  },
]

const happy = traceArchitecturePath(happyNodes, happyEdges, {
  sourceId: 'users',
  destId: 'ecs:web',
  protocol: 'TCP',
  port: 443,
})
if (!happy.reachable) fail('happy path should be reachable')
if (happy.hops.length !== 4) {
  fail(`happy hops expected 4, got ${happy.hops.length}`)
}
if (!happy.pathEdgeIds.has('t:alb>ecs')) {
  fail('happy path should light alb→ecs edge')
}
if (happy.blockedHop) fail('happy path must not block')
ok(`happy path ${happy.hops.length} hops TCP/443`)

const blocked = traceArchitecturePath(happyNodes, happyEdges, {
  sourceId: 'ecs:web',
  destId: 'users',
  protocol: 'UDP',
  port: 53,
})
if (blocked.reachable) fail('reverse path without edges should block')
if (blocked.blockedHop?.reason !== 'BLOCKED: no proven route in topology') {
  fail(`unexpected block reason: ${blocked.blockedHop?.reason}`)
}
ok('no-route blocks with topology message')

const lab = hairpinLabFixture()
const hook = detectHairpinLabHook(lab.nodes, lab.edges)
if (!hook || hook.clientId !== lab.hairpin.clientId) {
  fail('detectHairpinLabHook should see fixture Lab tags')
}
ok('hairpin lab hook detected from meta')

const hairpin = traceArchitecturePath(lab.nodes, lab.edges, {
  sourceId: lab.hairpin.clientId,
  destId: lab.hairpin.clientId,
  protocol: 'TCP',
  port: 80,
  hairpin: lab.hairpin,
})
if (hairpin.reachable) fail('client→ALB→same client should not be reachable')
if (hairpin.blockedHop?.reason !== 'BLOCKED: ALB hairpin') {
  fail(`expected ALB hairpin badge, got ${hairpin.blockedHop?.reason}`)
}
if (!hairpin.pathNodeIds.has(lab.hairpin.loadBalancerId)) {
  fail('hairpin path should include the ALB')
}
ok(
  `hairpin lab blocks at hop ${hairpin.blockedHop?.index} (${hairpin.hops.length} hops)`,
)

console.log('OK: architecture map Trace Path hop walk + hairpin stub')
