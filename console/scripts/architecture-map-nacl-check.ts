/**
 * Pure unit for bin/architecture-map-nacl-smoke.sh — stateless NACL
 * ephemeral-port trap (#925): DescribeNetworkAcls → reach facts, first-match
 * port-range evaluation, Trace Path return-leg hop, passive audit. Fixture
 * topologies live in testdata/architecture-map/trace-path-nacl.fixture.json
 * (also walked by the Trace Path check). No LocalEmu.
 */
import type {
  Instance,
  NetworkAcl,
  NetworkAclEntry,
  Subnet,
  Vpc,
} from '@aws-sdk/client-ec2'
import {
  NACL_FORWARD_REASON,
  NACL_RETURN_EGRESS_REASON,
  NACL_RETURN_INGRESS_REASON,
  naclLegsVerdict,
  naclPortRange,
  naclReach,
} from '../src/lib/architectureMapNacl'
import {
  detectNaclPathRisks,
  reachabilityAlerts,
  summarizeRisks,
  traceArchitecturePath,
} from '../src/lib/architectureMapTracePath'
import {
  buildEdges,
  buildNodes,
  networkAclGaps,
  readNetworkAcls,
  type AccountTopology,
  type ArchNaclEntry,
} from '../src/lib/topology'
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

// --- DescribeNetworkAcls → reach facts ---
function entry(
  n: number,
  egress: boolean,
  action: 'allow' | 'deny',
  protocol: string,
  cidr: string,
  ports?: [number, number],
): NetworkAclEntry {
  return {
    RuleNumber: n,
    Egress: egress,
    RuleAction: action,
    Protocol: protocol,
    CidrBlock: cidr,
    ...(ports ? { PortRange: { From: ports[0], To: ports[1] } } : {}),
  }
}

const acls: NetworkAcl[] = [
  {
    NetworkAclId: 'acl-custom',
    VpcId: 'vpc-n',
    Associations: [{ SubnetId: 'subnet-client' }],
    Entries: [
      entry(32767, false, 'deny', '-1', '0.0.0.0/0'),
      entry(200, false, 'allow', '17', '10.0.0.0/16', [53, 53]),
      entry(100, false, 'allow', '6', '0.0.0.0/0', [1024, 65535]),
      { RuleNumber: 120, Egress: false, RuleAction: 'allow', Protocol: '6', Ipv6CidrBlock: '::/0' },
      entry(100, true, 'allow', '-1', '0.0.0.0/0'),
    ],
  },
  {
    NetworkAclId: 'acl-default',
    VpcId: 'vpc-n',
    IsDefault: true,
    Associations: [{ SubnetId: 'subnet-server' }],
    Entries: [
      entry(100, false, 'allow', '-1', '0.0.0.0/0'),
      entry(100, true, 'allow', '-1', '0.0.0.0/0'),
    ],
  },
]
const custom = naclReach('subnet-client', acls)
eq('associated NACL id', custom.naclId, 'acl-custom')
eq(
  'entries ordered by rule number, IPv6 skipped, protocol names',
  custom.naclEntries?.map((e) => `${e.egress ? 'out' : 'in'}:${e.ruleNumber}:${e.protocol}:${e.allow ? 'allow' : 'deny'}`),
  ['in:100:tcp:allow', 'out:100:-1:allow', 'in:200:udp:allow', 'in:32767:-1:deny'],
)
eq('subnet without association → no facts', naclReach('subnet-x', acls), {})
eq('NACLs not read → no facts', naclReach('subnet-client', undefined), {})
ok('DescribeNetworkAcls → subnet reach (protocol numbers, rule order, IPv6 skipped, unread)')

// --- First-match range evaluation ---
function rule(
  n: number,
  egress: boolean,
  allow: boolean,
  protocol: string,
  cidr: string,
  lo: number | null,
  hi: number | null,
): ArchNaclEntry {
  return { ruleNumber: n, egress, protocol, allow, cidr, fromPort: lo, toPort: hi }
}
const peer = '10.0.1.10/32'
const denyAll = rule(32767, true, false, '-1', '0.0.0.0/0', null, null)
eq('allow-all', naclPortRange([rule(100, true, true, '-1', '0.0.0.0/0', null, null), denyAll], true, 'tcp', peer, 1024, 65535), 'allow')
eq('default deny only', naclPortRange([denyAll], true, 'tcp', peer, 1024, 65535), 'deny')
eq('whole range allowed', naclPortRange([rule(100, true, true, 'tcp', '0.0.0.0/0', 1024, 65535), denyAll], true, 'tcp', peer, 1024, 65535), 'allow')
eq('linux range only → partial', naclPortRange([rule(100, true, true, 'tcp', '0.0.0.0/0', 32768, 60999), denyAll], true, 'tcp', peer, 1024, 65535), 'partial')
eq('lower deny shadows later allow', naclPortRange([rule(50, true, false, 'tcp', '0.0.0.0/0', 1024, 65535), rule(100, true, true, '-1', '0.0.0.0/0', null, null), denyAll], true, 'tcp', peer, 1024, 65535), 'deny')
eq('deny carved out of an allow → partial', naclPortRange([rule(50, true, false, 'tcp', '0.0.0.0/0', 40000, 40009), rule(100, true, true, '-1', '0.0.0.0/0', null, null)], true, 'tcp', peer, 1024, 65535), 'partial')
eq('udp rule does not answer tcp', naclPortRange([rule(100, true, true, 'udp', '0.0.0.0/0', 1024, 65535), denyAll], true, 'tcp', peer, 1024, 65535), 'deny')
eq('ingress rules do not answer egress', naclPortRange([rule(100, false, true, '-1', '0.0.0.0/0', null, null)], true, 'tcp', peer, 1024, 65535), 'deny')
eq('rule for another CIDR is skipped', naclPortRange([rule(100, true, true, 'tcp', '10.9.0.0/16', 1024, 65535), denyAll], true, 'tcp', peer, 1024, 65535), 'deny')
eq('narrower rule than a CIDR peer is undecidable', naclPortRange([rule(100, true, true, 'tcp', '10.0.1.5/32', 1024, 65535), denyAll], true, 'tcp', '10.0.1.0/24', 1024, 65535), 'unknown')
eq('narrower rule outside the asked ports is ignored', naclPortRange([rule(100, true, true, 'tcp', '10.0.1.5/32', 22, 22), rule(110, true, true, '-1', '0.0.0.0/0', null, null)], true, 'tcp', '10.0.1.0/24', 1024, 65535), 'allow')
ok('naclPortRange: first match, shadowing, partial, protocol/direction/CIDR scoping')

// --- Describe → buildNodes → buildEdges → Trace Path + audit ---
const VPC = 'vpc-n'
const vpcs: Vpc[] = [{ VpcId: VPC, CidrBlock: '10.0.0.0/16', State: 'available' }]
const subnets: Subnet[] = [
  { SubnetId: 'subnet-client', VpcId: VPC, CidrBlock: '10.0.1.0/24', AvailabilityZone: 'us-east-1a', State: 'available' },
  { SubnetId: 'subnet-server', VpcId: VPC, CidrBlock: '10.0.2.0/24', AvailabilityZone: 'us-east-1a', State: 'available' },
]
function inst(id: string, subnetId: string, ip: string): Instance {
  return {
    InstanceId: id,
    SubnetId: subnetId,
    VpcId: VPC,
    PrivateIpAddress: ip,
    State: { Name: 'running' },
    Placement: { AvailabilityZone: 'us-east-1a' },
    SecurityGroups: [],
  }
}
const instances: Instance[] = [
  inst('i-client', 'subnet-client', '10.0.1.10'),
  inst('i-server', 'subnet-server', '10.0.2.20'),
]
function topoWith(networkAcls: NetworkAcl[] | undefined) {
  const base: Omit<AccountTopology, 'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'> = {
    vpcs,
    subnets,
    igws: [],
    nats: [],
    routeTables: [],
    ...(networkAcls ? { networkAcls } : {}),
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
    instances,
    hostedZones: [],
    zoneRecords: [],
    autoScalingGroups: [],
    tgTargets: {},
    tgTargetStates: {},
    securityGroups: [],
    lbTags: {},
    lbAttributes: {},
    tgAttributes: {},
  }
  const nodes = buildNodes(base)
  const { edges } = buildEdges(base, nodes, [])
  return { nodes, edges }
}

const trap: NetworkAcl[] = [
  {
    NetworkAclId: 'acl-client',
    VpcId: VPC,
    Associations: [{ SubnetId: 'subnet-client' }],
    Entries: [entry(100, false, 'allow', '-1', '0.0.0.0/0'), entry(100, true, 'allow', '-1', '0.0.0.0/0')],
  },
  {
    NetworkAclId: 'acl-server',
    VpcId: VPC,
    Associations: [{ SubnetId: 'subnet-server' }],
    Entries: [
      entry(100, false, 'allow', '6', '0.0.0.0/0', [443, 443]),
      entry(32767, false, 'deny', '-1', '0.0.0.0/0'),
      entry(32767, true, 'deny', '-1', '0.0.0.0/0'),
    ],
  },
]
const mapped = topoWith(trap)
const serverSubnet = mapped.nodes.find((n) => n.id === 'subnet:subnet-server')
eq('subnet meta carries the NACL id', serverSubnet?.meta.find((m) => m.label === 'Network ACL')?.value, 'acl-server')
const tr = traceArchitecturePath(mapped.nodes, mapped.edges, {
  sourceId: 'ec2:i-client',
  destId: 'ec2:i-server',
  protocol: 'TCP',
  port: 443,
})
eq('trace blocked on the server egress', tr.blockedHop?.reason, NACL_RETURN_EGRESS_REASON)
eq('blocked hop is the destination', tr.blockedHop?.nodeId, 'ec2:i-server')
const alerts = reachabilityAlerts(mapped.nodes, mapped.edges).filter(
  (a) => a.checkId === 'reachability.nacl_ephemeral_return',
)
eq('audit alerts: subnet + first compute', alerts.map((a) => a.nodeId).sort(), ['ec2:i-server', 'subnet:subnet-server'])
eq('audit severity', alerts.map((a) => a.severity), ['high', 'high'])
const rows = summarizeRisks({ hairpin: [], lbPath: [], egress: [], nacl: detectNaclPathRisks(mapped.nodes, mapped.edges) })
eq('banner row', rows.map((r) => `${r.key}×${r.count}`), ['nacl-ephemeral×1'])
ok('Describe* → map → Trace Path blocked hop + passive audit + banner row')

const unread = topoWith(undefined)
const trUnread = traceArchitecturePath(unread.nodes, unread.edges, {
  sourceId: 'ec2:i-client',
  destId: 'ec2:i-server',
  protocol: 'TCP',
  port: 443,
})
if (!trUnread.reachable) fail('NACLs not read must not block the trace')
if (!trUnread.hops.every((h) => !/NACL (allows|forward)/.test(h.reason))) {
  fail('NACLs not read: no hop may claim a NACL verdict')
}
if (reachabilityAlerts(unread.nodes, unread.edges).some((a) => a.checkId === 'reachability.nacl_ephemeral_return')) {
  fail('NACLs not read: no audit alert')
}
ok('DescribeNetworkAcls unavailable → NACL not evaluated, audit quiet')

const cases = loadCases('trace-path-nacl.fixture.json')

// --- Hop copy for the quiet / partial fixture cases ---
function hopCopy(caseId: string): { reachable: boolean; last: string } {
  const c = cases.find((x) => x.id === caseId)
  const t = c?.traces[0]
  if (!c || !t) fail(`fixture case ${caseId} missing`)
  const res = traceArchitecturePath(c.nodes, c.edges, {
    sourceId: t.source,
    destId: t.destination,
    protocol: t.protocol,
    port: t.port,
  })
  return { reachable: res.reachable, last: res.hops[res.hops.length - 1]?.reason ?? '' }
}
const partial = hopCopy('ephemeral-partial')
if (!partial.reachable || !/only partly allowed/.test(partial.last)) {
  fail(`ephemeral-partial hop must say "only partly allowed": ${partial.last}`)
}
const same = hopCopy('same-subnet')
if (!same.reachable || !/NACL.*not evaluated/.test(same.last) || /NACL (allows|forward)/.test(same.last)) {
  fail(`same-subnet hop must say NACL not evaluated: ${same.last}`)
}
const open = hopCopy('ephemeral-open')
if (!/NACL allows forward and return ephemeral/.test(open.last)) {
  fail(`ephemeral-open hop must claim the evaluated legs: ${open.last}`)
}
ok('hop copy: partial → "only partly allowed", same subnet → "NACL not evaluated", open → evaluated legs')

// --- A definite forward deny is not hidden by an unknown return leg ---
const fwd = naclLegsVerdict({ out: 'allow', into: 'deny', back: 'unknown', home: 'allow' })
eq('forward deny beats unknown return', fwd, { status: 'blocked', reason: NACL_FORWARD_REASON })
eq('forward deny beats unknown egress leg', naclLegsVerdict({ out: 'deny', into: 'unknown', back: 'allow', home: 'allow' }), { status: 'blocked', reason: NACL_FORWARD_REASON })
eq('forward deny beats a return deny', naclLegsVerdict({ out: 'deny', into: 'allow', back: 'deny', home: 'deny' }), { status: 'blocked', reason: NACL_FORWARD_REASON })
eq('unknown with no definite deny → not evaluated', naclLegsVerdict({ out: 'allow', into: 'allow', back: 'unknown', home: 'deny' }), null)
ok('naclLegsVerdict: forward deny reported even when a return leg is unknown')

// --- DescribeNetworkAcls read failure → gap, not a guess ---
async function checkReadFailure() {
  const failed = await readNetworkAcls(() => Promise.reject(new Error('NotImplemented')))
  eq('failing fetch → undefined', failed, undefined)
  eq('failing fetch → gap-network-acls', networkAclGaps(failed).map((g) => g.id), ['gap-network-acls'])
  const read = await readNetworkAcls(() => Promise.resolve(trap))
  eq('successful fetch passes the rules through', read?.length, 2)
  eq('successful fetch → no gap', networkAclGaps(read), [])
  eq('empty list is a read, not a failure', networkAclGaps([]), [])
  ok('gap-network-acls: failing fetcher → undefined + gap; success → no gap')
}

// --- Fixture traces use the exported reasons ---
const reasons = new Set([NACL_FORWARD_REASON, NACL_RETURN_EGRESS_REASON, NACL_RETURN_INGRESS_REASON])
const expected = cases.flatMap((c) => c.traces.map((t) => t.expectBlockReason).filter((r): r is string => r !== null))
for (const r of expected) {
  if (!reasons.has(r)) fail(`fixture expects an unknown NACL reason: ${r}`)
}
for (const want of reasons) {
  if (!expected.includes(want)) fail(`fixture never exercises: ${want}`)
}
void checkReadFailure().then(() => {
  console.log(`OK: architecture map NACL ephemeral-port check (${cases.length} fixture cases)`)
})
