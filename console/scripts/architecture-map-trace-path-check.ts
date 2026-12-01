/**
 * Pure unit for bin/architecture-map-trace-path-smoke.sh — Trace Path hop walk
 * + ALB/NLB hairpin (#921 / #922) + SG mismatch / cross-zone empty AZ (#923)
 * + fake-public / private NAT blackhole (#924).
 * Bundled with esbuild (no LocalEmu).
 */
import {
  ALB_HAIRPIN_REASON,
  CROSS_ZONE_BLACKHOLE_REASON,
  FAKE_PUBLIC_REASON,
  NAT_BLACKHOLE_REASON,
  NLB_LOOPBACK_REASON,
  SG_MISMATCH_REASON,
  applyHairpinAlerts,
  applyLbPathAlerts,
  applySubnetEgressAlerts,
  crossZoneBlackholeFixture,
  detectHairpinLabHook,
  detectHairpinRisks,
  detectLbPathRisks,
  detectSubnetEgressRisks,
  fakePublicSubnetFixture,
  hairpinLabFixture,
  natBlackholeFixture,
  nlbPreserveClientIpFixture,
  pickHairpinRisk,
  sgMismatchFixture,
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
  fail('detectHairpinLabHook should see fixture Lab tags / graph')
}
if (hook.kind !== 'alb-same-host') {
  fail(`expected alb-same-host, got ${hook.kind}`)
}
ok('ALB hairpin lab hook detected from meta + graph')

const hairpin = traceArchitecturePath(lab.nodes, lab.edges, {
  sourceId: lab.hairpin.clientId,
  destId: lab.hairpin.clientId,
  protocol: 'TCP',
  port: 80,
  hairpin: lab.hairpin,
})
if (hairpin.reachable) fail('client→ALB→same client should not be reachable')
if (hairpin.blockedHop?.reason !== ALB_HAIRPIN_REASON) {
  fail(`expected ${ALB_HAIRPIN_REASON}, got ${hairpin.blockedHop?.reason}`)
}
if (!hairpin.pathNodeIds.has(lab.hairpin.loadBalancerId)) {
  fail('hairpin path should include the ALB')
}
ok(
  `ALB hairpin blocks at hop ${hairpin.blockedHop?.index} (${hairpin.hops.length} hops)`,
)

const nlb = nlbPreserveClientIpFixture()
const nlbRisks = detectHairpinRisks(nlb.nodes, nlb.edges)
const nlbRisk = pickHairpinRisk(
  nlbRisks,
  'ec2:i-nlb-loop-client',
  'ec2:i-nlb-loop-peer',
)
if (!nlbRisk || nlbRisk.kind !== 'nlb-preserve-client-ip') {
  fail('NLB fixture should detect preserve_client_ip loopback risk')
}
ok('NLB preserve_client_ip risk detected from Type + meta')

const nlbTrace = traceArchitecturePath(nlb.nodes, nlb.edges, {
  sourceId: 'ec2:i-nlb-loop-client',
  destId: 'ec2:i-nlb-loop-peer',
  protocol: 'TCP',
  port: 80,
  hairpin: nlbRisk,
})
if (nlbTrace.reachable) {
  fail('peer→NLB→same-host peer should block under preserve_client_ip')
}
if (nlbTrace.blockedHop?.reason !== NLB_LOOPBACK_REASON) {
  fail(
    `expected ${NLB_LOOPBACK_REASON}, got ${nlbTrace.blockedHop?.reason}`,
  )
}
ok(
  `NLB loopback blocks at hop ${nlbTrace.blockedHop?.index} (${nlbTrace.hops.length} hops)`,
)

const withBadges = applyHairpinAlerts(lab.nodes, lab.edges)
const clientAlerts =
  withBadges.find((n) => n.id === lab.hairpin.clientId)?.alerts ?? []
if (!clientAlerts.some((a) => a.checkId === 'reachability.alb_hairpin')) {
  fail('static badge should stamp reachability.alb_hairpin on client')
}
ok(`static hairpin badge on client (${clientAlerts.length} finding(s))`)

const sgLab = sgMismatchFixture()
const sgRisks = detectLbPathRisks(sgLab.nodes, sgLab.edges)
if (!sgRisks.some((r) => r.kind === 'sg-mismatch')) {
  fail('sgMismatchFixture should detect target SG vs LB SG mismatch')
}
ok('ALB/target SG mismatch risk detected from meta')

const sgTrace = traceArchitecturePath(sgLab.nodes, sgLab.edges, {
  sourceId: 'ec2:i-sg-client',
  destId: 'ec2:i-sg-target',
  protocol: 'TCP',
  port: 80,
})
if (sgTrace.reachable) {
  fail('client→ALB→target with mismatched SG should block')
}
if (sgTrace.blockedHop?.reason !== SG_MISMATCH_REASON) {
  fail(`expected ${SG_MISMATCH_REASON}, got ${sgTrace.blockedHop?.reason}`)
}
ok(
  `SG mismatch blocks at hop ${sgTrace.blockedHop?.index} (${sgTrace.hops.length} hops)`,
)

const sgBadges = applyLbPathAlerts(sgLab.nodes, sgLab.edges)
const sgTargetAlerts =
  sgBadges.find((n) => n.id === 'ec2:i-sg-target')?.alerts ?? []
if (
  !sgTargetAlerts.some(
    (a) => a.checkId === 'reachability.alb_target_sg_mismatch',
  )
) {
  fail('static badge should stamp reachability.alb_target_sg_mismatch')
}
ok('static SG mismatch badge on target')

const czLab = crossZoneBlackholeFixture()
const czRisks = detectLbPathRisks(czLab.nodes, czLab.edges)
if (
  !czRisks.some(
    (r) => r.kind === 'cross-zone-empty-az' && r.emptyAz === 'local-1b',
  )
) {
  fail('crossZoneBlackholeFixture should flag empty AZ local-1b')
}
ok('cross-zone empty AZ blackhole risk detected')

const czTrace = traceArchitecturePath(czLab.nodes, czLab.edges, {
  sourceId: 'ec2:i-cz-client-1b',
  destId: 'ec2:i-cz-target-1a',
  protocol: 'TCP',
  port: 80,
})
if (czTrace.reachable) {
  fail('client in empty AZ with cross-zone off should blackhole')
}
if (czTrace.blockedHop?.reason !== CROSS_ZONE_BLACKHOLE_REASON) {
  fail(
    `expected ${CROSS_ZONE_BLACKHOLE_REASON}, got ${czTrace.blockedHop?.reason}`,
  )
}
ok(
  `cross-zone blackhole blocks at hop ${czTrace.blockedHop?.index} (${czTrace.hops.length} hops)`,
)

const czBadges = applyLbPathAlerts(czLab.nodes, czLab.edges)
const czLbAlerts =
  czBadges.find((n) => n.id === czLab.risk.loadBalancerId)?.alerts ?? []
if (
  !czLbAlerts.some((a) => a.checkId === 'reachability.cross_zone_empty_az')
) {
  fail('static badge should stamp reachability.cross_zone_empty_az on LB')
}
ok('static cross-zone empty AZ badge on LB')

const fakeLab = fakePublicSubnetFixture()
const fakeRisks = detectSubnetEgressRisks(fakeLab.nodes, fakeLab.edges)
if (!fakeRisks.some((r) => r.kind === 'fake-public')) {
  fail('fakePublicSubnetFixture should detect fake-public (no IGW route)')
}
if (!fakeRisks.some((r) => r.kind === 'fake-public-no-ip')) {
  fail('fakePublicSubnetFixture should detect missing public IP on instance')
}
ok('fake-public subnet + no public IP risks detected from RTB/meta')

const fakeTrace = traceArchitecturePath(fakeLab.nodes, fakeLab.edges, {
  sourceId: 'ec2:i-fake-public',
  destId: 'users',
  protocol: 'TCP',
  port: 443,
})
if (fakeTrace.reachable) {
  fail('fake-public path to Internet should block')
}
if (fakeTrace.blockedHop?.reason !== FAKE_PUBLIC_REASON) {
  fail(
    `expected ${FAKE_PUBLIC_REASON}, got ${fakeTrace.blockedHop?.reason}`,
  )
}
ok(
  `fake-public blocks at hop ${fakeTrace.blockedHop?.index} (${fakeTrace.hops.length} hops)`,
)

const fakeBadges = applySubnetEgressAlerts(fakeLab.nodes, fakeLab.edges)
const fakeSubnetAlerts =
  fakeBadges.find((n) => n.id === 'subnet:subnet-fake-public')?.alerts ?? []
if (
  !fakeSubnetAlerts.some(
    (a) => a.checkId === 'reachability.fake_public_subnet',
  )
) {
  fail('static badge should stamp reachability.fake_public_subnet')
}
ok('static fake-public badge on subnet')

const natLab = natBlackholeFixture()
const natRisks = detectSubnetEgressRisks(natLab.nodes, natLab.edges)
if (!natRisks.some((r) => r.kind === 'nat-blackhole')) {
  fail('natBlackholeFixture should detect private egress NAT blackhole')
}
if (!natRisks.some((r) => r.kind === 'nat-in-private')) {
  fail('natBlackholeFixture should detect NAT parked on private subnet')
}
ok('private egress NAT blackhole + NAT-in-private risks detected')

const natTrace = traceArchitecturePath(natLab.nodes, natLab.edges, {
  sourceId: 'ec2:i-private-app',
  destId: 'users',
  protocol: 'TCP',
  port: 443,
})
if (natTrace.reachable) {
  fail('private subnet without NAT egress should blackhole to Internet')
}
if (natTrace.blockedHop?.reason !== NAT_BLACKHOLE_REASON) {
  fail(
    `expected ${NAT_BLACKHOLE_REASON}, got ${natTrace.blockedHop?.reason}`,
  )
}
ok(
  `NAT blackhole blocks at hop ${natTrace.blockedHop?.index} (${natTrace.hops.length} hops)`,
)

const natBadges = applySubnetEgressAlerts(natLab.nodes, natLab.edges)
const natSubnetAlerts =
  natBadges.find((n) => n.id === 'subnet:subnet-private-app')?.alerts ?? []
if (
  !natSubnetAlerts.some(
    (a) => a.checkId === 'reachability.private_egress_nat_blackhole',
  )
) {
  fail(
    'static badge should stamp reachability.private_egress_nat_blackhole',
  )
}
ok('static private egress NAT blackhole badge on private subnet')

console.log(
  'OK: architecture map Trace Path hop walk + hairpin + SG/cross-zone + fake-public/NAT',
)
