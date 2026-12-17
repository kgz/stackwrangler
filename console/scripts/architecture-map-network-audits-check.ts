/**
 * Pure unit for bin/architecture-map-network-audits-smoke.sh — passive
 * reachability nodeAlerts pack (#930). Topologies come from
 * testdata/architecture-map/network-audits.fixture.json. No LocalEmu.
 */
import * as audits from '../src/lib/architectureMapNetworkAudits'
import { collectNetworkAuditAlerts } from '../src/lib/architectureMapNetworkAudits'
import { attachNodeAlerts, summarizeAlerts } from '../src/lib/nodeAlerts'
import type { AccountTopology, ArchEdge, ArchNode } from '../src/lib/topology'
import { loadAuditPack, mergeCases } from './lib/architectureMapFixtures'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

function emptyTopo(nodes: ArchNode[], edges: ArchEdge[]): AccountTopology {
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
    tgTargetStates: {},
    securityGroups: [],
    lbTags: {},
    lbAttributes: {},
    tgAttributes: {},
    nodes,
    edges,
    gaps: [],
  }
}

function assertUnique(label: string, ids: string[]) {
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) fail(`${label}: duplicate alert id ${id}`)
    seen.add(id)
  }
}

const doc = loadAuditPack()
const pack = mergeCases(doc.pack)
const alerts = collectNetworkAuditAlerts(pack.nodes, pack.edges)

if (!alerts.every((a) => a.source === 'reachability')) {
  fail('all pack alerts must be stamped source=reachability at the source')
}
assertUnique('pack', alerts.map((a) => a.id))

const types = [...new Set(alerts.map((a) => a.checkId))]
for (const id of doc.requiredBadgeTypes) {
  if (!types.includes(id)) fail(`pack missing required checkId ${id}`)
}
ok(`pack badge types ×${types.length}: ${types.join(', ')}`)

for (const id of doc.removedStubCheckIds) {
  if (alerts.some((a) => a.checkId === id)) {
    fail(`removed stub ${id} must not be emitted (no topology data backs it)`)
  }
}
if ('metaDrivenNetworkAuditAlerts' in audits || 'networkAuditLabPackFixture' in audits) {
  fail('fake-stub exports must stay deleted')
}
ok(`stubs gone: ${doc.removedStubCheckIds.join(', ')}`)

const topo = emptyTopo(pack.nodes, pack.edges)
const viaCollectors = attachNodeAlerts(topo)
const attached = viaCollectors.nodes.flatMap((n) =>
  (n.alerts ?? []).filter((a) => a.source === 'reachability'),
)
if (attached.length !== alerts.length) {
  fail(`default collectors attached ${attached.length} of ${alerts.length}`)
}
assertUnique('attached', attached.map((a) => a.id))
const summary = summarizeAlerts(topo)
if ((summary.bySource.reachability ?? 0) !== alerts.length) {
  fail(`summarizeAlerts reachability=${summary.bySource.reachability}, want ${alerts.length}`)
}
const secondPass = attachNodeAlerts(viaCollectors)
const again = secondPass.nodes.reduce((n, node) => n + (node.alerts?.length ?? 0), 0)
if (again !== attached.length) {
  fail('attaching twice must not multiply alerts')
}
ok(`attachNodeAlerts / summarizeAlerts reachability=${summary.bySource.reachability}`)

const clean = mergeCases(doc.clean)
const cleanAlerts = collectNetworkAuditAlerts(clean.nodes, clean.edges)
if (cleanAlerts.length !== 0) {
  fail(
    `clean topology must raise zero alerts, got: ${cleanAlerts.map((a) => `${a.nodeId}:${a.checkId}`).join(', ')}`,
  )
}
const cleanAttached = attachNodeAlerts(emptyTopo(clean.nodes, clean.edges))
if (cleanAttached.nodes.some((n) => (n.alerts ?? []).some((a) => a.source === 'reachability'))) {
  fail('clean topology must carry no reachability badges')
}
ok(`clean topology (${doc.clean.length} cases) → 0 alerts`)

console.log(
  `OK: architecture-map network audits pack (#930) types=${types.length} alerts=${alerts.length}`,
)
