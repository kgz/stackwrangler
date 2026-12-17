/**
 * Pure unit for bin/architecture-map-lambda-vpc-smoke.sh — Lambda in a VPC
 * without NAT / endpoints and Lambda subnet capacity (#927): ListFunctions
 * VpcConfig + subnet / route-table / endpoint facts → verdicts, passive audit
 * with remediation, Trace Path Lambda → S3 / SQS hop. Fixture topologies live
 * in testdata/architecture-map/trace-path-lambda-vpc.fixture.json. No LocalEmu.
 */
import type { FunctionConfiguration } from '@aws-sdk/client-lambda'
import {
  LAMBDA_VPC_NO_PATH_REASON,
  detectLambdaVpcRisks,
  lambdaVpcReach,
  subnetUsableIps,
} from '../src/lib/architectureMapLambdaVpc'
import {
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

// --- ListFunctions VpcConfig → reach fact ---
const fnVpc: FunctionConfiguration = {
  FunctionName: 'f',
  VpcConfig: { VpcId: 'vpc-1', SubnetIds: ['subnet-a', 'subnet-b'], SecurityGroupIds: ['sg-1'] },
}
eq('VpcConfig → fact', lambdaVpcReach(fnVpc), {
  vpcId: 'vpc-1',
  subnetIds: ['subnet-a', 'subnet-b'],
  securityGroupIds: ['sg-1'],
})
eq('no VpcConfig → not in a VPC', lambdaVpcReach({ FunctionName: 'f' }), null)
eq(
  'empty SubnetIds (reported for non-VPC functions) → not in a VPC',
  lambdaVpcReach({ FunctionName: 'f', VpcConfig: { SubnetIds: [], SecurityGroupIds: [], VpcId: '' } }),
  null,
)
eq(
  'VpcId missing stays absent',
  lambdaVpcReach({ FunctionName: 'f', VpcConfig: { SubnetIds: ['subnet-a'] } }),
  { subnetIds: ['subnet-a'], securityGroupIds: [] },
)
ok('lambdaVpcReach: VpcConfig → reach.lambdaVpc (null outside a VPC)')

// --- subnet size arithmetic ---
eq('/28 = 11 usable IPs (AWS reserves 5)', subnetUsableIps('10.0.0.0/28'), 11)
eq('/24 = 251', subnetUsableIps('10.0.0.0/24'), 251)
eq('/16 = 65531', subnetUsableIps('10.0.0.0/16'), 65531)
eq('/32 never negative', subnetUsableIps('10.0.0.1/32'), 0)
eq('unparseable CIDR', subnetUsableIps('—'), null)
eq('no CIDR', subnetUsableIps(null), null)
ok('subnetUsableIps')

// --- buildNodes puts the facts on the Lambda / subnet / VPC nodes ---
const baseTopo: Omit<AccountTopology, 'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'> = {
  vpcs: [{ VpcId: 'vpc-1', CidrBlock: '10.0.0.0/16', State: 'available' }],
  subnets: [
    { SubnetId: 'subnet-a', VpcId: 'vpc-1', CidrBlock: '10.0.1.0/28', AvailableIpAddressCount: 7 },
    { SubnetId: 'subnet-b', VpcId: 'vpc-1', CidrBlock: '10.0.2.0/24' },
  ],
  igws: [],
  nats: [],
  routeTables: [{ RouteTableId: 'rtb-main', VpcId: 'vpc-1', Associations: [{ Main: true }], Routes: [] }],
  loadBalancers: [],
  targetGroups: [],
  clusters: [],
  services: [],
  databases: [],
  queues: [],
  buckets: [],
  roles: [],
  iamUsers: [],
  lambdas: [fnVpc, { FunctionName: 'plain' }],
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
  vpcEndpoints: [],
}
const built = buildNodes(baseTopo)
const byId = (id: string) => built.find((n) => n.id === id)
const meta = (id: string, label: string) =>
  byId(id)?.meta.find((m) => m.label === label)?.value
eq('Lambda node carries the VPC fact', byId('lambda:f')?.reach?.lambdaVpc?.subnetIds, ['subnet-a', 'subnet-b'])
eq('Lambda subnets listed in the drawer meta', meta('lambda:f', 'VPC subnets'), 'subnet-a, subnet-b')
eq('Lambda outside a VPC has no reach', byId('lambda:plain')?.reach, undefined)
eq('subnet free IPs read', meta('subnet:subnet-a', 'Free IPs'), '7')
eq('subnet free IPs unreported → —', meta('subnet:subnet-b', 'Free IPs'), '—')
eq('VPC node carries endpoint facts (DescribeVpcEndpoints read)', byId('vpc:vpc-1')?.reach?.vpcEndpoints, [])
ok('buildNodes: Lambda VpcConfig, subnet free IPs, VPC endpoint graph')

// --- Fixture cases: audit + Trace Path ---
const CHECKS = [
  'reachability.lambda_vpc_no_egress',
  'reachability.lambda_vpc_subnet_small',
  'reachability.lambda_vpc_subnet_exhausted',
]
const exercisedChecks = new Set<string>()
let exercisedReason = false
const cases = loadCases('trace-path-lambda-vpc.fixture.json')
if (cases.length === 0) fail('no lambda-vpc fixture cases')
for (const c of cases) {
  const all = reachabilityAlerts(c.nodes, c.edges)
  const ids = new Set<string>()
  for (const a of all) {
    if (ids.has(a.id)) fail(`${c.id}: duplicate alert id ${a.id}`)
    ids.add(a.id)
    if (a.source !== 'reachability') fail(`${c.id}: alert not stamped reachability`)
  }
  const mine = all.filter((a) => a.checkId?.startsWith('reachability.lambda_vpc_'))
  const got = mine.map((a) => `${a.checkId}@${a.nodeId}`).sort()
  const want = c.expect.alerts.map((a) => `${a.checkId}@${a.nodeId}`).sort()
  eq(`${c.id} lambda-vpc alerts`, got, want)
  for (const a of mine) {
    if (a.checkId) exercisedChecks.add(a.checkId)
    if (!a.remediation || a.remediation.length < 40) {
      fail(`${c.id}: ${a.checkId} has no remediation copy`)
    }
    if (!a.detail) fail(`${c.id}: ${a.checkId} has no detail`)
  }
  const merged = mergeNodeAlerts(c.nodes, all)
  const kept = merged.reduce((n, node) => n + (node.alerts?.length ?? 0), 0)
  if (kept !== all.length) fail(`${c.id}: mergeNodeAlerts kept ${kept} of ${all.length}`)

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
    if (res.blockedHop?.reason === LAMBDA_VPC_NO_PATH_REASON) {
      exercisedReason = true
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
  }
}
for (const id of CHECKS) {
  if (!exercisedChecks.has(id)) fail(`fixture never exercises ${id}`)
}
if (!exercisedReason) fail(`fixture never exercises: ${LAMBDA_VPC_NO_PATH_REASON}`)
ok(`fixture cases ×${cases.length}: exact alert sets, remediation copy, Trace Path service hop, hop honesty`)

// --- Specific semantics ---
const byCase = new Map(cases.map((c) => [c.id, c]))
function need(id: string) {
  const c = byCase.get(id)
  if (!c) fail(`missing fixture case ${id}`)
  return c
}
function alertsOf(id: string, check: string) {
  const c = need(id)
  return reachabilityAlerts(c.nodes, c.edges).filter((a) => a.checkId === check)
}
function traceOf(id: string, kind: 'sqs' | 's3') {
  const c = need(id)
  return traceArchitecturePath(c.nodes, c.edges, {
    sourceId: `lambda:${id}-fn`,
    destId: kind === 'sqs' ? `sqs:http://sqs.local/000000000000/${id}-jobs` : `s3:${id}-bucket`,
    port: 443,
  })
}
const NO_EGRESS = 'reachability.lambda_vpc_no_egress'

const igw = alertsOf('igw-only', NO_EGRESS)[0]
if (!/Internet gateway route does not help/.test(igw?.detail ?? '')) {
  fail('IGW-routed subnet must say the IGW route does not help a Lambda ENI')
}
eq('IGW route with known use → high', igw?.severity, 'high')
const unknown = alertsOf('unknown-use-no-endpoints', NO_EGRESS)[0]
eq('unknown use, no NAT, no endpoints → medium', unknown?.severity, 'medium')
if (!/only talks to resources inside the VPC/.test(unknown?.detail ?? '') || !/nothing to do/.test(unknown?.remediation ?? '')) {
  fail('unknown-use finding must say it is fine for an RDS-only function')
}
const multi = alertsOf('multi-subnet-one-bad', NO_EGRESS)
if (!multi.every((a) => /multi-subnet-one-bad/.test(a.detail) && !/subnet-multi-subnet-one-bad-b \(/.test(a.detail))) {
  fail('multi-subnet finding must name only the subnet with no path')
}
eq('multi-subnet finding on the offending subnet only', multi.map((a) => a.nodeId).sort(), [
  'lambda:multi-subnet-one-bad-fn',
  'subnet:subnet-multi-subnet-one-bad',
])
const dnsOff = alertsOf('iface-dns-off', NO_EGRESS)[0]
if (!/private DNS off/.test(dnsOff?.detail ?? '')) fail('private-DNS-off reason must be named')
const sgDenied = alertsOf('iface-sg-denied', NO_EGRESS)[0]
if (!/inbound TCP\/443 from the function's security group/.test(sgDenied?.detail ?? '')) {
  fail('endpoint SG reason must be named')
}
const wrongRtb = alertsOf('gateway-wrong-rtb', NO_EGRESS)[0]
if (!/gateway endpoint vpce-gateway-wrong-rtb-s3 is not on route table/.test(wrongRtb?.detail ?? '')) {
  fail('gateway endpoint on the wrong route table must be named')
}
for (const check of CHECKS.slice(1)) {
  for (const a of alertsOf(check === CHECKS[1] ? 'subnet-small' : 'subnet-exhausted', check)) {
    if (!/heuristic/.test(a.detail) || !/not per concurrent execution/.test(a.detail)) {
      fail(`${check}: capacity copy must say it is a heuristic and ENIs do not follow concurrency`)
    }
  }
}
eq('/28 → medium', alertsOf('subnet-small', CHECKS[1])[0]?.severity, 'medium')
eq('exhausted → high', alertsOf('subnet-exhausted', CHECKS[2])[0]?.severity, 'high')
eq('free IPs equal to the combination count is not exhausted', alertsOf('subnet-boundary', CHECKS[2]).length + alertsOf('subnet-boundary', CHECKS[1]).length, 0)
if (!/only 1 IP is free — not enough to add an ENI per combination/.test(alertsOf('subnet-exhausted', CHECKS[2])[0]?.detail ?? '')) {
  fail('exhausted copy and boundary must agree (1 free < 2 combinations)')
}
eq('roomy /24 stays quiet', alertsOf('subnet-roomy', CHECKS[1]).length + alertsOf('subnet-roomy', CHECKS[2]).length, 0)
// PrivateLink endpoints are not AWS-service endpoints.
const pl = need('privatelink-only')
const plVpc = pl.nodes.find((n) => n.kind === 'vpc')
eq('PrivateLink endpoint present on the VPC', plVpc?.reach?.vpcEndpoints?.length, 1)
eq('PrivateLink endpoint is not an AWS service', plVpc?.reach?.vpcEndpoints?.[0]?.awsService, false)
eq('PrivateLink keeps its full service name', plVpc?.reach?.vpcEndpoints?.[0]?.service, 'com.amazonaws.vpce.us-east-1.vpce-svc-0abc123')
eq('PrivateLink-only VPC still gets the unknown-use medium finding', alertsOf('privatelink-only', NO_EGRESS)[0]?.severity, 'medium')
eq('PrivateLink-only with a known SQS use → high', alertsOf('privatelink-sqs-role', NO_EGRESS)[0]?.severity, 'high')
const awsOnly = need('iface-endpoint-ok').nodes.find((n) => n.kind === 'vpc')
eq('region-shaped name is an AWS service', awsOnly?.reach?.vpcEndpoints?.[0]?.awsService, true)
ok('semantics: IGW does not help, unknown use is medium, multi-subnet, endpoint reasons named, capacity copy is honest')

const natTrace = traceOf('nat-ok', 'sqs')
if (!/subnet-nat-ok via NAT/.test(natTrace.hops.at(-1)?.reason ?? '')) {
  fail('NAT-backed hop must say it goes through the NAT')
}
const ifaceTrace = traceOf('iface-endpoint-ok', 'sqs')
if (!/interface endpoint vpce-iface-endpoint-ok-sqs/.test(ifaceTrace.hops.at(-1)?.reason ?? '')) {
  fail('endpoint-backed hop must name the endpoint')
}
const gwTrace = traceOf('gateway-endpoint-ok', 's3')
if (!/gateway endpoint vpce-gateway-endpoint-ok-s3 on route table/.test(gwTrace.hops.at(-1)?.reason ?? '')) {
  fail('gateway-endpoint hop must name the route table')
}
const tgwTrace = traceOf('tgw-route', 'sqs')
if (tgwTrace.hops.some((h) => /Lambda subnet/.test(h.reason))) {
  fail('an unjudgeable (transit gateway) route must not produce a Lambda service verdict')
}
ok('Trace Path: NAT / interface endpoint / gateway endpoint hops say how the service is reached')

// --- Risks without the detector inputs stay quiet ---
const ng = need('no-nat-no-endpoint')
eq('detector finds the no-egress risk', detectLambdaVpcRisks(ng.nodes, ng.edges).map((r) => r.kind), ['no-egress'])
eq(
  'edges not needed for unknown use (no role)',
  detectLambdaVpcRisks(need('unknown-use-no-endpoints').nodes, []).map((r) => r.kind),
  ['no-egress'],
)
const rows = summarizeRisks({
  hairpin: [],
  lbPath: [],
  egress: [],
  lambdaVpc: [...detectLambdaVpcRisks(ng.nodes, ng.edges), ...detectLambdaVpcRisks(need('subnet-small').nodes, need('subnet-small').edges)],
})
eq(
  'banner rows',
  rows.map((r) => `${r.key}×${r.count}`).sort(),
  ['lambda-vpc-no-egress×1', 'lambda-vpc-subnet-small×1'],
)
ok('banner summary rows')

console.log(`OK: architecture map Lambda-in-VPC check (${cases.length} fixture cases)`)
