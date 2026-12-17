/**
 * Pure unit for bin/architecture-map-policy-deny-smoke.sh — VPC DNS flags and
 * resource-policy deny on an open path (#929): Describe* → reach facts, the
 * request context handed to the evaluator, per-path policy verdicts, passive
 * DNS badges, Trace Path network-blocked vs policy-blocked hops.
 *
 * Policy answers are replayed from testdata/architecture-map/
 * trace-path-policy-deny.fixture.json (`decisions`, recorded from the LocalEmu
 * IAM evaluator); this check does not evaluate policy documents. No LocalEmu.
 */
import type {
  RouteTable,
  Subnet,
  VpcEndpoint,
} from '@aws-sdk/client-ec2'
import {
  VPCE_NO_ENDPOINT_REASON,
  vpcEndpointReach,
} from '../src/lib/architectureMapVpcEndpoints'
import {
  ABSENT_KEY,
  BUCKET_POLICY_DENY_PREFIX,
  DNS_SUPPORT_OFF_REASON,
  ENDPOINT_POLICY_DENY_PREFIX,
  QUEUE_POLICY_DENY_PREFIX,
  callContext,
  detectVpcDnsRisks,
  vpcDnsReach,
  type ArchPolicyDecision,
  type PolicyDecider,
} from '../src/lib/architectureMapPolicyDeny'
import {
  detectVpcDnsRisksOnMap,
  mergeNodeAlerts,
  reachabilityAlerts,
  summarizeRisks,
  traceArchitecturePath,
} from '../src/lib/architectureMapTracePath'
import type { ArchNode } from '../src/lib/topology'
import {
  fixtureFileDoc,
  isRecord,
  loadCases,
} from './lib/architectureMapFixtures'
import {
  SCENARIOS,
  buildScenario,
  idsFor,
  queryKey,
} from './lib/policyDenyScenarios'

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

const FILE = 'trace-path-policy-deny.fixture.json'

function isDecisionRow(
  v: unknown,
): v is { key: string; answer: ArchPolicyDecision } {
  return (
    isRecord(v) &&
    typeof v.key === 'string' &&
    isRecord(v.answer) &&
    (v.answer.decision === 'allowed' ||
      v.answer.decision === 'explicitDeny' ||
      v.answer.decision === 'implicitDeny') &&
    Array.isArray(v.answer.missing) &&
    Array.isArray(v.answer.sids)
  )
}

const recorded = new Map<string, ArchPolicyDecision>()
const doc = fixtureFileDoc(FILE)
if (doc.issue !== 929) fail(`${FILE}: missing issue number`)
for (const row of Array.isArray(doc.decisions) ? doc.decisions : []) {
  if (!isDecisionRow(row)) fail(`${FILE}: bad decision row`)
  const answer: ArchPolicyDecision = {
    decision: row.answer.decision,
    missing: row.answer.missing.filter((m): m is string => typeof m === 'string'),
    sids: row.answer.sids.filter((m): m is string => typeof m === 'string'),
  }
  recorded.set(row.key, answer)
}
if (recorded.size === 0) fail(`${FILE}: no recorded decisions`)

function replay(calls: string[]): PolicyDecider {
  return async (q) => {
    const key = queryKey(q)
    calls.push(key)
    const hit = recorded.get(key)
    if (!hit) fail(`no recorded evaluator answer for ${q.action} ${q.resourceArn} ${JSON.stringify(q.context)}`)
    return hit
  }
}

// --- Describe* → reach facts ---
const VPC = 'vpc-d'
const subnets: Subnet[] = [
  { SubnetId: 'subnet-a', VpcId: VPC },
  { SubnetId: 'subnet-x', VpcId: 'vpc-other' },
]
const routeTables: RouteTable[] = [
  {
    RouteTableId: 'rtb-a',
    VpcId: VPC,
    Associations: [{ SubnetId: 'subnet-a', Main: false }],
    Routes: [{ DestinationPrefixListId: 'pl-s3', GatewayId: 'vpce-routed', State: 'active' }],
  },
]
const POLICY = '{"Statement":[]}'
const endpoints: VpcEndpoint[] = [
  { VpcEndpointId: 'vpce-gw', VpcEndpointType: 'Gateway', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.s3', State: 'available', RouteTableIds: ['rtb-a'], PolicyDocument: POLICY },
  { VpcEndpointId: 'vpce-routed', VpcEndpointType: 'Gateway', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.dynamodb', State: 'available' },
  { VpcEndpointId: 'vpce-if', VpcEndpointType: 'Interface', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.sqs', State: 'available', PrivateDnsEnabled: true },
  { VpcEndpointId: 'vpce-pl', VpcEndpointType: 'Interface', VpcId: VPC, ServiceName: 'com.amazonaws.vpce.us-east-1.vpce-svc-0123456789abcdef0', State: 'available', PrivateDnsEnabled: true },
  { VpcEndpointId: 'vpce-pending', VpcEndpointType: 'Gateway', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.s3', State: 'pending' },
  { VpcEndpointId: 'vpce-elsewhere', VpcEndpointType: 'Gateway', VpcId: 'vpc-other', ServiceName: 'com.amazonaws.us-east-1.s3', State: 'available' },
  { VpcEndpointId: 'vpce-gwlb', VpcEndpointType: 'GatewayLoadBalancer', VpcId: VPC, ServiceName: 'com.amazonaws.us-east-1.s3', State: 'available' },
]
const reach = {
  ...vpcDnsReach({ support: true, hostnames: false }),
  ...vpcEndpointReach(VPC, endpoints, routeTables, subnets, []),
}
eq('DNS flags read', [reach.dnsSupport, reach.dnsHostnames], [true, false])
eq(
  'endpoints of this VPC only, available interface / gateway',
  reach.vpcEndpoints?.map((e) => `${e.id}:${e.type}:${e.service}:${e.awsService}`),
  ['vpce-gw:gateway:s3:true', 'vpce-routed:gateway:dynamodb:true', 'vpce-if:interface:sqs:true', 'vpce-pl:interface:com.amazonaws.vpce.us-east-1.vpce-svc-0123456789abcdef0:false'],
)
eq('endpoint policy document carried', reach.vpcEndpoints?.[0]?.policyDocument, POLICY)
eq('no policy document on a default endpoint', reach.vpcEndpoints?.[1]?.policyDocument, undefined)
eq('route to the endpoint counts as association', reach.vpcEndpoints?.[1]?.routeTableIds, ['rtb-a'])
eq('interface private DNS read', reach.vpcEndpoints?.[2]?.privateDns, true)
eq('gateway has no private DNS fact', reach.vpcEndpoints?.[0]?.privateDns, null)
eq('subnet → route table', reach.rtbBySubnet, { 'subnet-a': 'rtb-a' })
eq('DNS flag unread → only the flag read', vpcDnsReach({ support: false }), { dnsSupport: false })
eq('nothing read → no facts', vpcDnsReach(undefined), {})
eq('endpoints unread → no endpoint facts', vpcEndpointReach(VPC, undefined, routeTables, subnets, []), {})
ok('Describe* → VPC reach (DNS flags, endpoint policy, state / type filter, PrivateLink not an AWS service)')

// --- request context given to the evaluator ---
eq('public path context', callContext('vpc-1', null), {
  'aws:SourceVpc': ABSENT_KEY,
  'aws:SourceVpce': ABSENT_KEY,
  'aws:VpcSourceIp': ABSENT_KEY,
})
eq('endpoint path context', callContext('vpc-1', 'vpce-1'), {
  'aws:SourceVpc': 'vpc-1',
  'aws:SourceVpce': 'vpce-1',
  'aws:SourceIp': ABSENT_KEY,
})
ok('request context: VPC keys only on the endpoint path; absent keys use the placeholder, unknowable keys stay out')

async function main() {
// --- scenarios replay: Describe* → verdicts equals the recorded fixture ---
const cases = loadCases(FILE)
const byId = new Map(cases.map((c) => [c.id, c]))
if (cases.length !== SCENARIOS.length) {
  fail(`fixture has ${cases.length} cases, scenarios ${SCENARIOS.length}`)
}
const exercised = new Set<string>()
for (const s of SCENARIOS) {
  const c = byId.get(s.id)
  if (!c) fail(`fixture case ${s.id} missing (regenerate the fixture)`)
  const calls: string[] = []
  const built = await buildScenario(s, replay(calls))
  if (built.evalFailures !== 0) fail(`${s.id}: ${built.evalFailures} evaluator failures`)
  if (JSON.stringify(built.nodes) !== JSON.stringify(c.nodes)) {
    fail(`${s.id}: nodes built from the Describe* shapes differ from the fixture`)
  }
  if (JSON.stringify(built.edges) !== JSON.stringify(c.edges)) {
    fail(`${s.id}: edges differ from the fixture`)
  }

  // passive audit
  const all = reachabilityAlerts(c.nodes, c.edges)
  const ids = new Set<string>()
  for (const a of all) {
    if (ids.has(a.id)) fail(`${s.id}: duplicate alert id ${a.id}`)
    ids.add(a.id)
    if (a.source !== 'reachability') fail(`${s.id}: alert not stamped reachability`)
  }
  eq(
    `${s.id} DNS alerts`,
    all
      .filter((a) => a.checkId?.startsWith('reachability.vpc_dns_'))
      .map((a) => `${a.checkId}@${a.nodeId}`)
      .sort(),
    [...s.expect.dnsAlerts].sort(),
  )
  const merged = mergeNodeAlerts(c.nodes, all)
  const kept = merged.reduce((n, node) => n + (node.alerts?.length ?? 0), 0)
  if (kept !== all.length) fail(`${s.id}: mergeNodeAlerts kept ${kept} of ${all.length}`)

  // trace
  const t = c.traces[0]
  if (!t) fail(`${s.id}: no trace`)
  const res = traceArchitecturePath(c.nodes, c.edges, {
    sourceId: t.source,
    destId: t.destination,
    protocol: t.protocol,
    port: t.port,
  })
  const label = `${s.id} ${t.source}→${t.destination}`
  if (res.reachable !== s.expect.reachable) {
    fail(`${label}: reachable=${res.reachable}, want ${s.expect.reachable} (${res.blockedHop?.reason ?? 'no block'})`)
  }
  if (res.blockedHop?.reason !== (s.expect.blockReason ?? undefined)) {
    fail(`${label}: reason "${res.blockedHop?.reason}", want "${s.expect.blockReason}"`)
  }
  if ((res.blockedHop?.blockedBy ?? null) !== s.expect.blockedBy) {
    fail(`${label}: blockedBy ${res.blockedHop?.blockedBy}, want ${s.expect.blockedBy}`)
  }
  if (res.blockedHop) {
    exercised.add(s.expect.blockedBy ?? 'none')
    // DNS flags belong to the VPC; every other block (policy, no path) lands on the service like #926's hops.
    const wantNode = res.blockedHop.reason === DNS_SUPPORT_OFF_REASON ? `vpc:${idsFor(s.id).vpc}` : t.destination
    if (res.blockedHop.nodeId !== wantNode) {
      fail(`${label}: blocked hop on ${res.blockedHop.nodeId}, want ${wantNode}`)
    }
    if (res.hops.at(-1) !== res.blockedHop) fail(`${label}: hops continue past the blocked hop`)
  }
  for (const h of res.hops) {
    if (h.status === 'ok' && h.blockedBy) fail(`${label}: ok hop carries blockedBy`)
    if (h.status === 'ok' && h.index > 1 && !/not evaluated/i.test(h.reason)) {
      fail(`${label}: ok hop is not honest about checks: "${h.reason}"`)
    }
    if (/NACL (allows|forward)|SG egress|SG ingress allows|LB listener/i.test(h.reason)) {
      fail(`${label}: hop claims a check that never ran: "${h.reason}"`)
    }
  }
  if (s.expect.someHopHas && !res.hops.some((h) => h.reason.includes(s.expect.someHopHas ?? ''))) {
    fail(`${label}: no hop says "${s.expect.someHopHas}": ${res.hops.map((h) => h.reason).join(' | ')}`)
  }
  if (s.id === 'clean' && calls.length !== 0) {
    fail(`clean: ${calls.length} evaluator calls for a topology with no policy documents`)
  }
}
if (!exercised.has('policy') || !exercised.has('network')) {
  fail('fixture must exercise both a policy-blocked and a network-blocked hop')
}
ok(`scenarios ×${SCENARIOS.length}: Describe* → verdicts match the fixture; exact alerts; Trace Path network- vs policy-blocked; hop honesty`)

// --- reasons are the documented constants ---
const reasons = SCENARIOS.map((s) => s.expect.blockReason ?? '')
const denyPrefixes: ReadonlyArray<readonly [string, string]> = [
  ['bucket policy', BUCKET_POLICY_DENY_PREFIX],
  ['queue policy', QUEUE_POLICY_DENY_PREFIX],
  ['endpoint policy', ENDPOINT_POLICY_DENY_PREFIX],
]
for (const [name, prefix] of denyPrefixes) {
  if (!reasons.some((r) => r.startsWith(prefix))) fail(`no scenario exercises the ${name} deny reason`)
}
if (!reasons.includes(DNS_SUPPORT_OFF_REASON)) fail('no scenario exercises DNS support off')
if (!reasons.includes(VPCE_NO_ENDPOINT_REASON)) fail('no scenario exercises the no-path reason')
ok('every block reason (bucket / queue / endpoint policy, DNS support, no path) is exercised')

// --- evaluator failure / unread inputs never read as allowed ---
const failing: PolicyDecider = async () => null
const deny = SCENARIOS.find((s) => s.id === 'deny-vpce-via-nat')
if (!deny) fail('scenario deny-vpce-via-nat missing')
const failed = await buildScenario(deny, failing)
if (failed.evalFailures === 0) fail('a null evaluator answer must be counted as a failure')
const failedTrace = traceArchitecturePath(failed.nodes, failed.edges, {
  sourceId: `ec2:${idsFor(deny.id).instance}`,
  destId: `s3:${idsFor(deny.id).bucket}`,
  port: 443,
})
if (!failedTrace.reachable || !/not evaluated: policy evaluator unavailable/.test(failedTrace.hops.at(-1)?.reason ?? '')) {
  fail(`evaluator failure must stay "not evaluated", got: ${failedTrace.hops.at(-1)?.reason}`)
}
ok('evaluator failure → counted, hop says not evaluated (never a silent allow or deny)')

// --- endpoints unread: no path claim, falls back to the generic no-route block ---
const clean = byId.get('clean')
if (!clean) fail('clean case missing')
const stripped = clean.nodes.map((n): ArchNode => {
  if (n.kind !== 'vpc' || !n.reach) return n
  const { vpcEndpoints: _e, rtbBySubnet: _r, ...rest } = n.reach
  return { ...n, reach: rest }
})
const unread = traceArchitecturePath(stripped, clean.edges, {
  sourceId: 'ec2:i-clean',
  destId: 's3:clean-bkt',
  port: 443,
})
if (unread.reachable || unread.blockedHop?.reason !== 'BLOCKED: no proven route in topology') {
  fail(`unread endpoints must not produce a service verdict: ${unread.blockedHop?.reason}`)
}
if (unread.blockedHop?.blockedBy !== undefined) fail('generic no-route block must not claim a cause')
ok('DescribeVpcEndpoints unread → no service verdict (generic no-route hop, no cause claimed)')

// --- DNS audit semantics ---
const vpcNode = (reachFacts: ArchNode['reach']): ArchNode => ({
  id: 'vpc:v1',
  kind: 'vpc',
  layer: 'networking',
  label: 'v1',
  vpcId: 'v1',
  meta: [],
  reach: reachFacts,
})
const rdsNode: ArchNode = { id: 'rds:db1', kind: 'rds', layer: 'data', label: 'db1', vpcId: 'v1', meta: [] }
const computeNode: ArchNode = { id: 'ec2:i-1', kind: 'ec2', layer: 'compute', label: 'i-1', vpcId: 'v1', meta: [] }
const none = () => []
const one = () => [computeNode]
eq('support off, no compute → quiet', detectVpcDnsRisks([vpcNode({ dnsSupport: false })], none), [])
eq('support off with compute → high', detectVpcDnsRisks([vpcNode({ dnsSupport: false })], one).map((r) => `${r.kind}:${r.severity}`), ['dns-support-off:high'])
eq('hostnames off, RDS depends → medium', detectVpcDnsRisks([vpcNode({ dnsSupport: true, dnsHostnames: false }), rdsNode], none).map((r) => `${r.kind}:${r.severity}:${r.relatedId}`), ['dns-hostnames-off:medium:rds:db1'])
eq('hostnames off, nothing depends → quiet', detectVpcDnsRisks([vpcNode({ dnsSupport: true, dnsHostnames: false })], one), [])
eq('flags unread → quiet', detectVpcDnsRisks([vpcNode({})], one), [])
eq('both on → quiet', detectVpcDnsRisks([vpcNode({ dnsSupport: true, dnsHostnames: true }), rdsNode], one), [])
eq(
  'private-DNS interface endpoint depends on hostnames',
  detectVpcDnsRisks(
    [vpcNode({ dnsSupport: true, dnsHostnames: false, vpcEndpoints: [{ id: 'vpce-1', type: 'interface', service: 'sqs', awsService: true, privateDns: true, subnetIds: [], securityGroupIds: [], routeTableIds: [] }] })],
    none,
  ).length,
  1,
)
eq(
  'PrivateLink private-DNS endpoint is not an AWS service dependency',
  detectVpcDnsRisks(
    [vpcNode({ dnsSupport: true, dnsHostnames: false, vpcEndpoints: [{ id: 'vpce-pl', type: 'interface', service: 'com.amazonaws.vpce.us-east-1.vpce-svc-1', awsService: false, privateDns: true, subnetIds: [], securityGroupIds: [], routeTableIds: [] }] })],
    none,
  ).length,
  0,
)
ok('DNS audit: support off needs compute; hostnames off needs a private-name user; unread / healthy / unrelated stay quiet')

const dnsCase = byId.get('dns-support-off')
const hostCase = byId.get('dns-hostnames-off')
if (!dnsCase || !hostCase) fail('dns cases missing')
const rows = summarizeRisks({
  hairpin: [],
  lbPath: [],
  egress: [],
  dns: [
    ...detectVpcDnsRisksOnMap(dnsCase.nodes, dnsCase.edges),
    ...detectVpcDnsRisksOnMap(hostCase.nodes, hostCase.edges),
  ],
})
eq('banner rows', rows.map((r) => `${r.key}×${r.count}`), ['dns-support-off×1', 'dns-hostnames-off×1'])
ok('banner summary rows for DNS risks')

console.log(`OK: architecture map policy-deny / DNS check (${SCENARIOS.length} scenarios, ${recorded.size} recorded evaluator answers)`)
}

void main()
