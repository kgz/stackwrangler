/**
 * Pure unit for bin/architecture-map-vpce-smoke.sh — VPC endpoint traps (#926):
 * DescribeVpcEndpoints / DescribeRouteTables → reach facts, per-endpoint
 * verdicts, Trace Path compute → S3 / SQS hop, passive audit. Fixture
 * topologies live in testdata/architecture-map/trace-path-vpce.fixture.json.
 * No LocalEmu.
 */
import type {
  RouteTable,
  SecurityGroup,
  Subnet,
  VpcEndpoint,
} from '@aws-sdk/client-ec2'
import {
  VPCE_GATEWAY_RTB_REASON,
  VPCE_NO_ENDPOINT_REASON,
  VPCE_PRIVATE_DNS_REASON,
  VPCE_SG_REASON,
  vpcEndpointReach,
} from '../src/lib/architectureMapVpcEndpoints'
import { subnetRouteTable } from '../src/lib/architectureMapReach'
import {
  detectVpceRisksOnMap,
  mergeNodeAlerts,
  reachabilityAlerts,
  summarizeRisks,
  traceArchitecturePath,
} from '../src/lib/architectureMapTracePath'
import { buildNodes, type AccountTopology } from '../src/lib/topology'
import { loadCases } from './lib/architectureMapFixtures'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

function eq<T>(label: string, got: T, want: T) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
  }
}

// --- Describe* → reach facts ---
const VPC = 'vpc-d'
const subnets: Subnet[] = [
  { SubnetId: 'subnet-a', VpcId: VPC },
  { SubnetId: 'subnet-b', VpcId: VPC },
  { SubnetId: 'subnet-x', VpcId: 'vpc-other' },
]
const routeTables: RouteTable[] = [
  {
    RouteTableId: 'rtb-a',
    VpcId: VPC,
    Associations: [{ SubnetId: 'subnet-a', Main: false }],
    Routes: [{ DestinationPrefixListId: 'pl-s3', GatewayId: 'vpce-gw-routed', State: 'active' }],
  },
  { RouteTableId: 'rtb-main', VpcId: VPC, Associations: [{ Main: true }], Routes: [] },
]
const groups: SecurityGroup[] = [
  {
    GroupId: 'sg-ep',
    IpPermissions: [
      { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, UserIdGroupPairs: [{ GroupId: 'sg-app' }] },
    ],
  },
]
const endpoints: VpcEndpoint[] = [
  {
    VpcEndpointId: 'vpce-if',
    VpcEndpointType: 'Interface',
    VpcId: VPC,
    ServiceName: 'com.amazonaws.us-east-1.ecr.api',
    State: 'available',
    PrivateDnsEnabled: false,
    SubnetIds: ['subnet-a'],
    Groups: [{ GroupId: 'sg-ep' }],
  },
  {
    VpcEndpointId: 'vpce-gw-assoc',
    VpcEndpointType: 'Gateway',
    VpcId: VPC,
    ServiceName: 'com.amazonaws.us-east-1.s3',
    State: 'available',
    RouteTableIds: ['rtb-main'],
  },
  {
    VpcEndpointId: 'vpce-gw-routed',
    VpcEndpointType: 'Gateway',
    VpcId: VPC,
    ServiceName: 'com.amazonaws.us-east-1.dynamodb',
    State: 'available',
  },
  { VpcEndpointId: 'vpce-deleted', VpcEndpointType: 'Interface', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.sqs', State: 'deleted' },
  { VpcEndpointId: 'vpce-pending', VpcEndpointType: 'Gateway', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.s3', State: 'pending' },
  { VpcEndpointId: 'vpce-elsewhere', VpcEndpointType: 'Gateway', VpcId: 'vpc-other', ServiceName: 'com.amazonaws.us-east-1.s3', State: 'available' },
  { VpcEndpointId: 'vpce-gwlb', VpcEndpointType: 'GatewayLoadBalancer', VpcId: VPC, ServiceName: 'com.amazonaws.vpce.us-east-1.vpce-svc-1', State: 'available' },
  { VpcEndpointId: 'vpce-privatelink', VpcEndpointType: 'Interface', VpcId: VPC, ServiceName: 'com.amazonaws.vpce.us-east-1.vpce-svc-0123456789abcdef0', State: 'available', PrivateDnsEnabled: false },
]
const reach = vpcEndpointReach(VPC, endpoints, routeTables, subnets, groups)
eq(
  'endpoints of this VPC only, available (pending / deleted dropped), interface/gateway',
  reach.vpcEndpoints?.map((e) => `${e.id}:${e.type}:${e.service}`),
  ['vpce-if:interface:ecr.api', 'vpce-gw-assoc:gateway:s3', 'vpce-gw-routed:gateway:dynamodb', 'vpce-privatelink:interface:com.amazonaws.vpce.us-east-1.vpce-svc-0123456789abcdef0'],
)
const pl = reach.vpcEndpoints?.find((e) => e.id === 'vpce-privatelink')
eq('PrivateLink name keeps its full name and is not an AWS service', [pl?.service, pl?.awsService], ['com.amazonaws.vpce.us-east-1.vpce-svc-0123456789abcdef0', false])
eq('interface private DNS read', reach.vpcEndpoints?.[0]?.privateDns, false)
eq('gateway has no private DNS fact', reach.vpcEndpoints?.[1]?.privateDns, null)
eq('endpoint SG ingress mapped', reach.vpcEndpoints?.[0]?.sgIngress?.length, 1)
eq('association via the RouteTableIds field', reach.vpcEndpoints?.[1]?.routeTableIds, ['rtb-main'])
eq('association via a route to the endpoint', reach.vpcEndpoints?.[2]?.routeTableIds, ['rtb-a'])
eq('subnet → route table (explicit, else main), other VPC skipped', reach.rtbBySubnet, {
  'subnet-a': 'rtb-a',
  'subnet-b': 'rtb-main',
})
eq('not read → no facts', vpcEndpointReach(VPC, undefined, routeTables, subnets, groups), {})
eq('no route table for the subnet VPC', subnetRouteTable('subnet-x', 'vpc-other', routeTables)?.RouteTableId, undefined)
eq('explicit association wins over main', subnetRouteTable('subnet-a', VPC, routeTables)?.RouteTableId, 'rtb-a')
eq('implicit association → VPC main table', subnetRouteTable('subnet-b', VPC, routeTables)?.RouteTableId, 'rtb-main')
const sgUnread = vpcEndpointReach(VPC, endpoints, routeTables, subnets, [])
eq('undescribed endpoint SG → no ingress facts', sgUnread.vpcEndpoints?.[0]?.sgIngress, undefined)
ok('DescribeVpcEndpoints → VPC reach (type, private DNS, SG ingress, RTB association, state filter)')

// --- buildNodes puts the facts on the VPC node; unread stays absent ---
const baseTopo: Omit<AccountTopology, 'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'> = {
  vpcs: [{ VpcId: VPC, CidrBlock: '10.0.0.0/16', State: 'available' }],
  subnets,
  igws: [],
  nats: [],
  routeTables,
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
  securityGroups: groups,
  lbTags: {},
  lbAttributes: {},
  tgAttributes: {},
}
const vpcNode = (topo: typeof baseTopo) => buildNodes(topo).find((n) => n.id === `vpc:${VPC}`)
eq('VPC node carries endpoint facts', vpcNode({ ...baseTopo, vpcEndpoints: endpoints })?.reach?.vpcEndpoints?.length, 4)
eq('DescribeVpcEndpoints unread → VPC node has no reach', vpcNode(baseTopo)?.reach, undefined)
ok('buildNodes: VPC reach present when read, absent when unread')

// --- Fixture cases: audit + Trace Path ---
const REASONS = new Set([
  VPCE_PRIVATE_DNS_REASON,
  VPCE_SG_REASON,
  VPCE_GATEWAY_RTB_REASON,
  VPCE_NO_ENDPOINT_REASON,
])
const exercised = new Set<string>()
const cases = loadCases('trace-path-vpce.fixture.json')
if (cases.length === 0) fail('no vpce fixture cases')
for (const c of cases) {
  const all = reachabilityAlerts(c.nodes, c.edges)
  const ids = new Set<string>()
  for (const a of all) {
    if (ids.has(a.id)) fail(`${c.id}: duplicate alert id ${a.id}`)
    ids.add(a.id)
    if (a.source !== 'reachability') fail(`${c.id}: alert not stamped reachability`)
  }
  if (c.expect.alertCount !== null && all.length !== c.expect.alertCount) {
    fail(`${c.id}: ${all.length} alerts, want ${c.expect.alertCount}`)
  }
  const got = all
    .filter((a) => a.checkId?.startsWith('reachability.vpce_'))
    .map((a) => `${a.checkId}@${a.nodeId}`)
    .sort()
  const want = c.expect.alerts.map((a) => `${a.checkId}@${a.nodeId}`).sort()
  eq(`${c.id} vpce alerts`, got, want)
  const merged = mergeNodeAlerts(c.nodes, all)
  const kept = merged.reduce((n, node) => n + (node.alerts?.length ?? 0), 0)
  if (kept !== all.length) fail(`${c.id}: mergeNodeAlerts kept ${kept} of ${all.length}`)

  const risks = detectVpceRisksOnMap(c.nodes, c.edges)
  const sev = new Map(
    all
      .filter((a) => a.checkId?.startsWith('reachability.vpce_'))
      .map((a) => [a.checkId, a.severity]),
  )
  if (risks.length > 0) {
    const want = risks.some((r) => r.severity === 'high') ? 'high' : 'medium'
    if (!all.some((a) => a.checkId?.startsWith('reachability.vpce_') && a.severity === want)) {
      fail(`${c.id}: missing ${want} severity (${[...sev.values()].join(',')})`)
    }
  }

  for (const t of c.traces) {
    const label = `${c.id} ${t.source}→${t.destination}`
    const res = traceArchitecturePath(c.nodes, c.edges, {
      sourceId: t.source,
      destId: t.destination,
      protocol: t.protocol,
      port: t.port,
    })
    if (res.reachable !== t.expectReachable) {
      fail(`${label}: reachable=${res.reachable}, want ${t.expectReachable} (${res.blockedHop?.reason ?? 'no block'})`)
    }
    if (t.expectBlockReason && res.blockedHop?.reason !== t.expectBlockReason) {
      fail(`${label}: reason "${res.blockedHop?.reason}", want "${t.expectBlockReason}"`)
    }
    if (res.blockedHop && REASONS.has(res.blockedHop.reason)) {
      exercised.add(res.blockedHop.reason)
      eq(`${label} blocked hop is the service`, res.blockedHop.nodeId, t.destination)
    }
    for (const hop of res.hops) {
      if (hop.status === 'ok' && hop.index > 1 && !/not evaluated/i.test(hop.reason)) {
        fail(`${label}: ok hop is not honest about checks: "${hop.reason}"`)
      }
      if (/NACL (allows|forward)|SG egress|LB listener/i.test(hop.reason)) {
        fail(`${label}: hop claims a check that never ran: "${hop.reason}"`)
      }
    }
    if (res.hops.some((h) => /no endpoint used/.test(h.reason)) && risks.some((r) => r.kind === 'endpoint-sg')) {
      fail(`${label}: Trace Path says no endpoint used while the audit reports an endpoint SG block`)
    }
    if (t.expectReachable && t.expectBlockReason === null) {
      const last = res.hops.at(-1)?.reason ?? ''
      if (res.hops.length === 3 && !/ · /.test(last)) fail(`${label}: service hop says nothing: "${last}"`)
    }
  }
}
for (const r of REASONS) {
  if (!exercised.has(r)) fail(`fixture never exercises: ${r}`)
}
ok(`fixture cases ×${cases.length}: exact alert sets, severities, Trace Path service hop, hop honesty`)

// --- Specific semantics ---
const byId = new Map(cases.map((c) => [c.id, c]))
function need(id: string) {
  const c = byId.get(id)
  if (!c) fail(`missing fixture case ${id}`)
  return c
}
const dnsNat = need('dns-off-nat')
const dnsNatTrace = traceArchitecturePath(dnsNat.nodes, dnsNat.edges, {
  sourceId: 'ec2:i-dns-off-nat',
  destId: 'sqs:http://sqs.local/000000000000/dns-off-nat-jobs',
  port: 443,
})
if (!/through the NAT, not the endpoint/.test(dnsNatTrace.hops.at(-1)?.reason ?? '')) {
  fail('NAT-backed private-DNS-off hop must say it goes through the NAT')
}
const okSg = need('dns-on-sg-ok')
const okSgTrace = traceArchitecturePath(okSg.nodes, okSg.edges, {
  sourceId: 'ec2:i-dns-on-sg-ok',
  destId: 'sqs:http://sqs.local/000000000000/dns-on-sg-ok-jobs',
  port: 443,
})
if (!/endpoint SG allows TCP\/443/.test(okSgTrace.hops.at(-1)?.reason ?? '')) {
  fail('healthy interface endpoint hop must name the endpoint SG verdict')
}
const unreadSg = need('sg-unread')
const unreadTrace = traceArchitecturePath(unreadSg.nodes, unreadSg.edges, {
  sourceId: 'ec2:i-sg-unread',
  destId: 'sqs:http://sqs.local/000000000000/sg-unread-jobs',
  port: 443,
})
if (!/endpoint SG not evaluated/.test(unreadTrace.hops.at(-1)?.reason ?? '')) {
  fail('unread endpoint SG must be reported as not evaluated')
}
ok('NAT-backed hop names the NAT; healthy / unread endpoint SG verdicts are stated honestly')

const sgCase = need('endpoint-sg-denied')
const rows = summarizeRisks({
  hairpin: [],
  lbPath: [],
  egress: [],
  vpce: detectVpceRisksOnMap(sgCase.nodes, sgCase.edges),
})
eq('banner row', rows.map((r) => `${r.key}×${r.count}`), ['vpce-endpoint-sg×1'])
ok('banner summary row')

console.log(`OK: architecture map VPC endpoint check (${cases.length} fixture cases)`)
