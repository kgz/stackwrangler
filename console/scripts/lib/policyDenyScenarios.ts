/**
 * Describe*-shaped topologies for the #929 check (typed against the SDK, no
 * casts). Each scenario is one VPC with one instance and a bucket and/or queue;
 * `buildScenario` runs it through the real topology.ts buildNodes / buildEdges
 * and architectureMapPolicyDeny.applyPolicyFacts. Policy answers come from a
 * `PolicyDecider` (replayed from testdata/architecture-map/trace-path-policy-deny.fixture.json).
 */
import type {
  Instance,
  RouteTable,
  Subnet,
  Vpc,
  VpcEndpoint,
} from '@aws-sdk/client-ec2'
import {
  applyPolicyFacts,
  type PolicyDecider,
  type PolicyFacts,
  type PolicyQuery,
  type VpcDnsFlags,
} from '../../src/lib/architectureMapPolicyDeny'
import {
  buildEdges,
  buildNodes,
  type AccountTopology,
  type ArchEdge,
  type ArchNode,
} from '../../src/lib/topology'

export type Ids = {
  vpc: string
  subnet: string
  rtb: string
  instance: string
  bucket: string
  queue: string
  queueUrl: string
  bucketArn: string
  queueArn: string
}

export function idsFor(id: string): Ids {
  const queue = `${id}-q`
  return {
    vpc: `vpc-${id}`,
    subnet: `subnet-${id}`,
    rtb: `rtb-${id}`,
    instance: `i-${id}`,
    bucket: `${id}-bkt`,
    queue,
    queueUrl: `http://sqs.local/000000000000/${queue}`,
    bucketArn: `arn:aws:s3:::${id}-bkt`,
    queueArn: `arn:aws:sqs:us-east-1:000000000000:${queue}`,
  }
}

/** string = policy document, null = none, 'unread' = the read failed. */
export type PolicyRead = string | null | 'unread'

export type ScenarioExpect = {
  trace: 'bucket' | 'queue'
  reachable: boolean
  /** Exact reason of the blocked hop (null when reachable). */
  blockReason: string | null
  blockedBy: 'network' | 'policy' | null
  /** Substring some hop must contain. */
  someHopHas?: string
  /** `checkId@node` pairs of the DNS badges. */
  dnsAlerts: string[]
}

export type Scenario = {
  id: string
  description: string
  dns?: VpcDnsFlags
  egress: 'nat' | 'igw' | 'none'
  endpoints?: (ids: Ids) => VpcEndpoint[]
  bucketPolicy?: (ids: Ids) => PolicyRead
  queuePolicy?: (ids: Ids) => PolicyRead
  expect: ScenarioExpect
}

const BOTH_DNS: VpcDnsFlags = { support: true, hostnames: true }

function doc(...statements: object[]): string {
  return JSON.stringify({ Version: '2012-10-17', Statement: statements })
}

function denyNotVpce(arns: string[], vpce: string, action: string): string {
  return doc({
    Sid: 'DenyNotFromVpce',
    Effect: 'Deny',
    Principal: '*',
    Action: action,
    Resource: arns,
    Condition: { StringNotEquals: { 'aws:SourceVpce': vpce } },
  })
}

const bucketArns = (i: Ids) => [i.bucketArn, `${i.bucketArn}/*`]

const s3Gateway = (i: Ids, associated: boolean, policy?: string): VpcEndpoint => ({
  VpcEndpointId: 'vpce-s3gw',
  VpcEndpointType: 'Gateway',
  VpcId: i.vpc,
  ServiceName: 'com.amazonaws.us-east-1.s3',
  State: 'available',
  RouteTableIds: associated ? [i.rtb] : [],
  ...(policy ? { PolicyDocument: policy } : {}),
})

const sqsInterface = (i: Ids, privateDns: boolean): VpcEndpoint => ({
  VpcEndpointId: 'vpce-sqsif',
  VpcEndpointType: 'Interface',
  VpcId: i.vpc,
  ServiceName: 'com.amazonaws.us-east-1.sqs',
  State: 'available',
  PrivateDnsEnabled: privateDns,
  SubnetIds: [i.subnet],
})

export const SCENARIOS: Scenario[] = [
  {
    id: 'deny-vpce-via-nat',
    description:
      'Bucket policy Denies anything not from vpce-s3gw. The gateway endpoint exists but is not on the subnet route table, so the call leaves through the NAT: network path open, policy-blocked.',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: (i) => [s3Gateway(i, false)],
    bucketPolicy: (i) => denyNotVpce(bucketArns(i), 'vpce-s3gw', 's3:*'),
    expect: {
      trace: 'bucket',
      reachable: false,
      blockReason:
        'BLOCKED: bucket policy denies s3:GetObject from vpc-deny-vpce-via-nat via the public endpoint [DenyNotFromVpce]',
      blockedBy: 'policy',
      dnsAlerts: [],
    },
  },
  {
    id: 'deny-vpce-via-endpoint',
    description:
      'Same bucket policy, gateway endpoint on the route table: the call carries aws:SourceVpce = vpce-s3gw, the Deny does not match, the path is reachable.',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: (i) => [s3Gateway(i, true)],
    bucketPolicy: (i) => denyNotVpce(bucketArns(i), 'vpce-s3gw', 's3:*'),
    expect: {
      trace: 'bucket',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'bucket policy: no matching Deny for s3:GetObject',
      dnsAlerts: [],
    },
  },
  {
    id: 'deny-wrong-vpce',
    description:
      'Bucket policy only trusts another endpoint (vpce-other); the call goes through vpce-s3gw, which the StringNotEquals Deny does not exempt.',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: (i) => [s3Gateway(i, true)],
    bucketPolicy: (i) => denyNotVpce(bucketArns(i), 'vpce-other', 's3:*'),
    expect: {
      trace: 'bucket',
      reachable: false,
      blockReason:
        'BLOCKED: bucket policy denies s3:GetObject from vpc-deny-wrong-vpce via vpce-s3gw [DenyNotFromVpce]',
      blockedBy: 'policy',
      dnsAlerts: [],
    },
  },
  {
    id: 'deny-other-vpc',
    description:
      'Bucket policy Denies anything whose aws:SourceVpc is not vpc-trusted; the call comes through the endpoint from this VPC.',
    dns: BOTH_DNS,
    egress: 'igw',
    endpoints: (i) => [s3Gateway(i, true)],
    bucketPolicy: (i) =>
      doc({
        Sid: 'DenyOutsideTrustedVpc',
        Effect: 'Deny',
        Principal: '*',
        Action: 's3:GetObject',
        Resource: `${i.bucketArn}/*`,
        Condition: { StringNotEquals: { 'aws:SourceVpc': 'vpc-trusted' } },
      }),
    expect: {
      trace: 'bucket',
      reachable: false,
      blockReason:
        'BLOCKED: bucket policy denies s3:GetObject from vpc-deny-other-vpc via vpce-s3gw [DenyOutsideTrustedVpc]',
      blockedBy: 'policy',
      dnsAlerts: [],
    },
  },
  {
    id: 'endpoint-policy-deny',
    description:
      'The endpoint policy only allows another bucket, so the open endpoint path still says no for this one.',
    dns: BOTH_DNS,
    egress: 'none',
    endpoints: (i) => [
      s3Gateway(
        i,
        true,
        doc({
          Effect: 'Allow',
          Principal: '*',
          Action: 's3:*',
          Resource: ['arn:aws:s3:::someone-elses-bkt', 'arn:aws:s3:::someone-elses-bkt/*'],
        }),
      ),
    ],
    bucketPolicy: () => null,
    expect: {
      trace: 'bucket',
      reachable: false,
      blockReason:
        'BLOCKED: VPC endpoint policy denies s3:GetObject on vpce-s3gw (no Allow statement matches)',
      blockedBy: 'policy',
      dnsAlerts: [],
    },
  },
  {
    id: 'endpoint-policy-allow',
    description:
      'Endpoint policy allows this bucket: reachable over the endpoint with no default route at all.',
    dns: BOTH_DNS,
    egress: 'none',
    endpoints: (i) => [
      s3Gateway(
        i,
        true,
        doc({
          Effect: 'Allow',
          Principal: '*',
          Action: 's3:GetObject',
          Resource: `${i.bucketArn}/*`,
        }),
      ),
    ],
    bucketPolicy: () => null,
    expect: {
      trace: 'bucket',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'endpoint policy allows s3:GetObject',
      dnsAlerts: [],
    },
  },
  {
    id: 'queue-deny-via-interface',
    description:
      'Queue policy Denies anything not from vpce-trusted; the call goes through the interface endpoint vpce-sqsif (private DNS on).',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: (i) => [sqsInterface(i, true)],
    queuePolicy: (i) => denyNotVpce([i.queueArn], 'vpce-trusted', 'sqs:*'),
    expect: {
      trace: 'queue',
      reachable: false,
      blockReason:
        'BLOCKED: queue policy denies sqs:SendMessage from vpc-queue-deny-via-interface via vpce-sqsif [DenyNotFromVpce]',
      blockedBy: 'policy',
      dnsAlerts: [],
    },
  },
  {
    id: 'dns-support-off',
    description:
      'enableDnsSupport off: nothing in the VPC resolves service hostnames. Network-blocked before any policy is looked at.',
    dns: { support: false, hostnames: true },
    egress: 'nat',
    endpoints: (i) => [s3Gateway(i, true)],
    bucketPolicy: () => null,
    expect: {
      trace: 'bucket',
      reachable: false,
      blockReason: 'BLOCKED: VPC DNS support off · service hostname does not resolve',
      blockedBy: 'network',
      dnsAlerts: [
        'reachability.vpc_dns_support_off@vpc:vpc-dns-support-off',
        'reachability.vpc_dns_support_off@ec2:i-dns-support-off',
      ],
    },
  },
  {
    id: 'dns-hostnames-off',
    description:
      'enableDnsHostnames off with an interface endpoint whose private DNS is on: the endpoint name cannot resolve privately, so the call falls back to the public endpoint through the NAT (reachable, flagged).',
    dns: { support: true, hostnames: false },
    egress: 'nat',
    endpoints: (i) => [sqsInterface(i, true)],
    queuePolicy: () => null,
    expect: {
      trace: 'queue',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'interface endpoint vpce-sqsif private DNS cannot resolve',
      dnsAlerts: [
        'reachability.vpc_dns_hostnames_off@vpc:vpc-dns-hostnames-off',
        'reachability.vpc_dns_hostnames_off@ec2:i-dns-hostnames-off',
      ],
    },
  },
  {
    id: 'hostnames-off-nothing-needs-it',
    description:
      'enableDnsHostnames off but nothing in the VPC needs a private name (no private-DNS endpoint, no RDS): no badge.',
    dns: { support: true, hostnames: false },
    egress: 'nat',
    endpoints: () => [],
    bucketPolicy: () => null,
    expect: {
      trace: 'bucket',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'no bucket policy or endpoint policy to evaluate',
      dnsAlerts: [],
    },
  },
  {
    id: 'source-ip-unknown',
    description:
      'Bucket policy Denies anything outside 203.0.113.0/24 by aws:SourceIp. The NAT address is not read, so the evaluator reports the key missing: reachable, and the hop says not decidable.',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: () => [],
    bucketPolicy: (i) =>
      doc({
        Sid: 'DenyOutsideOffice',
        Effect: 'Deny',
        Principal: '*',
        Action: 's3:GetObject',
        Resource: `${i.bucketArn}/*`,
        Condition: { NotIpAddress: { 'aws:SourceIp': '203.0.113.0/24' } },
      }),
    expect: {
      trace: 'bucket',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'not decidable: aws:SourceIp unknown',
      dnsAlerts: [],
    },
  },
  {
    id: 'policy-unread',
    description: 'GetBucketPolicy failed: the hop says the policy was not evaluated, never allowed.',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: () => [],
    bucketPolicy: () => 'unread',
    expect: {
      trace: 'bucket',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'not evaluated: resource policy could not be read',
      dnsAlerts: [],
    },
  },
  {
    id: 'no-service-path',
    description:
      'No endpoint and no default route: network-blocked (a policy cannot be the reason).',
    dns: BOTH_DNS,
    egress: 'none',
    endpoints: () => [],
    bucketPolicy: () => null,
    expect: {
      trace: 'bucket',
      reachable: false,
      blockReason:
        'BLOCKED: no VPC endpoint and no default route to reach the service',
      blockedBy: 'network',
      dnsAlerts: [],
    },
  },
  {
    id: 'clean',
    description: 'No policies, healthy DNS, NAT route: reachable, zero badges.',
    dns: BOTH_DNS,
    egress: 'nat',
    endpoints: () => [],
    bucketPolicy: () => null,
    expect: {
      trace: 'bucket',
      reachable: true,
      blockReason: null,
      blockedBy: null,
      someHopHas: 'no bucket policy or endpoint policy to evaluate',
      dnsAlerts: [],
    },
  },
]

function routeTableFor(i: Ids, egress: Scenario['egress']): RouteTable {
  const routes: RouteTable['Routes'] = [
    { DestinationCidrBlock: '10.0.0.0/16', GatewayId: 'local', State: 'active' },
  ]
  if (egress === 'nat') {
    routes.push({ DestinationCidrBlock: '0.0.0.0/0', NatGatewayId: 'nat-1', State: 'active' })
  }
  if (egress === 'igw') {
    routes.push({ DestinationCidrBlock: '0.0.0.0/0', GatewayId: 'igw-1', State: 'active' })
  }
  return {
    RouteTableId: i.rtb,
    VpcId: i.vpc,
    Associations: [{ SubnetId: i.subnet, Main: false }],
    Routes: routes,
  }
}

export type Built = {
  nodes: ArchNode[]
  edges: ArchEdge[]
  evalFailures: number
  facts: PolicyFacts
}

const ENV = { region: 'us-east-1', account: '000000000000' }

export async function buildScenario(
  s: Scenario,
  decide: PolicyDecider,
): Promise<Built> {
  const i = idsFor(s.id)
  const vpc: Vpc = { VpcId: i.vpc, CidrBlock: '10.0.0.0/16', State: 'available' }
  const subnet: Subnet = {
    SubnetId: i.subnet,
    VpcId: i.vpc,
    CidrBlock: '10.0.1.0/24',
    AvailabilityZone: 'us-east-1a',
    State: 'available',
  }
  const instance: Instance = {
    InstanceId: i.instance,
    VpcId: i.vpc,
    SubnetId: i.subnet,
    PrivateIpAddress: '10.0.1.10',
    State: { Name: 'running' },
    Placement: { AvailabilityZone: 'us-east-1a' },
    Tags: [{ Key: 'Name', Value: i.instance }],
  }
  const routeTables = [routeTableFor(i, s.egress)]
  const withBucket = s.expect.trace === 'bucket' || s.bucketPolicy !== undefined
  const withQueue = s.expect.trace === 'queue' || s.queuePolicy !== undefined
  const topo: Omit<AccountTopology, 'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'> = {
    vpcs: [vpc],
    subnets: [subnet],
    igws: [],
    nats: [],
    routeTables,
    loadBalancers: [],
    targetGroups: [],
    clusters: [],
    services: [],
    databases: [],
    queues: withQueue ? [{ url: i.queueUrl, name: i.queue }] : [],
    buckets: withBucket ? [i.bucket] : [],
    roles: [],
    iamUsers: [],
    lambdas: [],
    instances: [instance],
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
  const resourcePolicies: PolicyFacts['resourcePolicies'] = {}
  const bucket = s.bucketPolicy?.(i)
  if (withBucket && bucket !== 'unread') resourcePolicies[`s3:${i.bucket}`] = bucket ?? null
  const queue = s.queuePolicy?.(i)
  if (withQueue && queue !== 'unread') {
    resourcePolicies[`sqs:${i.queueUrl}`] = queue ?? null
  }
  const endpoints = s.endpoints?.(i)
  const facts: PolicyFacts = {
    vpcDns: s.dns ? { [i.vpc]: s.dns } : {},
    ...(endpoints ? { endpoints } : {}),
    resourcePolicies,
  }
  const applied = await applyPolicyFacts(
    buildNodes(topo),
    facts,
    { routeTables, subnets: [subnet], ...ENV },
    decide,
    (fn) => fn(),
  )
  const nodes = applied.nodes
  return {
    nodes,
    edges: buildEdges(topo, nodes, []).edges,
    evalFailures: applied.evalFailures,
    facts,
  }
}

/** Stable key of a query, for the recorded evaluator answers. */
export function queryKey(q: PolicyQuery): string {
  return JSON.stringify([
    q.action,
    q.resourceArn,
    q.policies,
    q.resourcePolicy ?? null,
    Object.entries(q.context).sort(([a], [b]) => a.localeCompare(b)),
  ])
}
