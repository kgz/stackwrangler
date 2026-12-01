/**
 * Pure unit for bin/architecture-map-network-audits-smoke.sh — passive
 * reachability nodeAlerts pack (#930). No LocalEmu.
 */
import {
  applyNetworkAuditAlerts,
  collectNetworkAuditAlerts,
  metaDrivenNetworkAuditAlerts,
  networkAuditLabPackFixture,
} from '../src/lib/architectureMapNetworkAudits'
import { attachNodeAlerts, summarizeAlerts } from '../src/lib/nodeAlerts'
import type { AccountTopology, ArchNode } from '../src/lib/topology'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

function emptyTopo(
  nodes: ArchNode[],
  edges: AccountTopology['edges'] = [],
): AccountTopology {
  return {
    fetchedAt: new Date().toISOString(),
    fetchMs: 0,
    vpcs: [],
    subnets: [],
    igws: [],
    nats: [],
    routeTables: [],
    loadBalancers: [],
    targetGroups: [],
    clusters: [],
    services: [],
    databases: [],
    queues: [],
    buckets: [],
    roles: [],
    iamUsers: [],
    lambdas: [],
    instances: [],
    hostedZones: [],
    zoneRecords: [],
    autoScalingGroups: [],
    tgTargets: {},
    nodes,
    edges,
    gaps: [],
  }
}

const pack = networkAuditLabPackFixture()
if (pack.badgeTypes.length < 2) {
  fail(
    `lab pack must yield ≥2 reachability badge types, got ${pack.badgeTypes.length}: ${pack.badgeTypes.join(',')}`,
  )
}
ok(
  `lab pack badge types ×${pack.badgeTypes.length}: ${pack.badgeTypes.slice(0, 6).join(', ')}${pack.badgeTypes.length > 6 ? '…' : ''}`,
)

const need = [
  'reachability.alb_hairpin',
  'reachability.alb_target_sg_mismatch',
]
for (const id of need) {
  if (!pack.badgeTypes.includes(id)) {
    fail(`lab pack missing required checkId ${id}`)
  }
}
ok('hairpin + SG mismatch badge types present')

const alerts = collectNetworkAuditAlerts(pack.nodes, pack.edges)
if (!alerts.every((a) => a.source === 'reachability')) {
  fail('all pack alerts must use source=reachability')
}
ok(`collectNetworkAuditAlerts source=reachability (${alerts.length} findings)`)

const attached = applyNetworkAuditAlerts(pack.nodes, pack.edges)
const withFindings = attached.filter((n) => (n.alerts?.length ?? 0) > 0)
if (withFindings.length < 2) {
  fail(`expected ≥2 nodes with badges, got ${withFindings.length}`)
}
ok(`Findings-only filter would keep ${withFindings.length} nodes`)

const stubs = metaDrivenNetworkAuditAlerts(pack.nodes)
for (const id of [
  'reachability.lambda_vpc_blackhole',
  'reachability.vpc_dns_flags',
  'reachability.fake_public_subnet',
]) {
  if (!stubs.some((a) => a.checkId === id)) {
    fail(`meta stub missing ${id}`)
  }
}
ok('meta stubs: lambda VPC / DNS flags / fake-public')

const topo = emptyTopo(pack.nodes, pack.edges)
const viaCollectors = attachNodeAlerts(topo)
const reachAlerts = viaCollectors.nodes.flatMap((n) =>
  (n.alerts ?? []).filter((a) => a.source === 'reachability'),
)
if (reachAlerts.length < 2) {
  fail(
    `DEFAULT collectors should attach reachability findings (got ${reachAlerts.length})`,
  )
}
const summary = summarizeAlerts(topo)
if ((summary.bySource.reachability ?? 0) < 2) {
  fail(
    `summarizeAlerts reachability count too low: ${JSON.stringify(summary.bySource)}`,
  )
}
ok(
  `attachNodeAlerts / summarizeAlerts reachability=${summary.bySource.reachability}`,
)

console.log(
  `OK: architecture-map network audits pack (#930) types=${pack.badgeTypes.length}`,
)
