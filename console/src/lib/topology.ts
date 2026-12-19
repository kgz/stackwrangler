import { config } from './config'
import { listBuckets } from './s3'
import {
  applyPolicyFacts,
  type ArchPolicyVerdict,
} from './architectureMapPolicyDeny'
import {
  collectPolicyFacts,
  policyEvalGap,
  simulateDecider,
} from './architectureMapPolicyLive'
import {
  listInstances,
  listInternetGateways,
  listNatGateways,
  listNetworkAcls,
  listRouteTables,
  listSecurityGroups,
  listSubnets,
  listVpcEndpoints,
  listVpcs,
  nameTag,
  type Instance,
  type InternetGateway,
  type NatGateway,
  type NetworkAcl,
  type RouteTable,
  type SecurityGroup,
  type Subnet,
  type Vpc,
  type VpcEndpoint,
} from './ec2'
import {
  describeClusters,
  describeServices,
  describeTaskDefinition,
  listClusterArns,
  listServiceArns,
  type Cluster,
  type Service,
} from './ecs'
import {
  describeLoadBalancerAttributesForMap,
  describeTagsForMap,
  describeTargetGroupAttributesForMap,
  describeTargetHealthForMap,
  listLoadBalancers,
  listTargetGroups,
  type LoadBalancer,
  type TargetGroup,
} from './elbv2'
import { lambdaVpcReach } from './architectureMapLambdaVpc'
import { naclReach } from './architectureMapNacl'
import { vpcEndpointReach } from './architectureMapVpcEndpoints'
import { collectTargetHealth } from './targetHealthCollect'
import {
  listAutoScalingGroups,
  type AutoScalingGroup,
} from './autoscaling'
import {
  listHostedZones,
  listResourceRecordSets,
  type HostedZone,
  type ResourceRecordSet,
} from './route53'
import { listDbInstances, type DBInstance } from './rds'
import { listQueueRefs, type SqsQueue } from './sqs'
import {
  GetPolicyCommand,
  GetPolicyVersionCommand,
  GetRolePolicyCommand,
  IAMClient,
  ListAttachedRolePoliciesCommand,
  ListRolePoliciesCommand,
  ListRolesCommand,
  ListUsersCommand,
  type Role,
  type User,
} from '@aws-sdk/client-iam'
import {
  LambdaClient,
  ListFunctionsCommand,
  type FunctionConfiguration,
} from '@aws-sdk/client-lambda'
import { emuAbortReason, emuCreds, emuLimit, emuSendOpts } from './emu'
import {
  ec2Reach,
  labFromTags,
  lbReach,
  natReach,
  subnetDefaultRouteTarget,
  subnetNamedPublic,
  tgReach,
} from './architectureMapReach'
import { isAccountTopology } from './topologyGuard'
import { singleFlight } from './singleFlight'
import {
  parseTopologyDeadlineMs,
  topologyCancelError,
  TopologyUnreachableError,
  unreachableFromSnapshotBody,
  withTopologyDeadline,
} from './topologyDeadline'

export { isAccountTopology }

const MAX_IAM_USERS = 400
const MAX_ROLES = 300
const MAX_LAMBDAS = 200

/** Parse tenant id from tags or crm-tenant-NNNN / arch-map names. */
export function tenantFromTags(
  tags: Array<{ Key?: string; Value?: string }> | undefined,
  nameHint?: string,
): string | undefined {
  const fromTag = tags?.find((t) => t.Key === 'awsbox:tenant')?.Value
  if (fromTag) return fromTag
  const hint = nameHint ?? ''
  const m =
    /^crm-tenant-(\d+)/i.exec(hint) ||
    /tenant-(\d+)/i.exec(hint) ||
    /^t(\d{4})\b/i.exec(hint)
  if (m?.[1]) return `t${m[1].padStart(4, '0')}`
  if (hint.includes('arch-map') || hint.startsWith('arch-map')) return 'lab'
  if (hint.includes('platform')) return 'platform'
  if (hint.includes('classic-3tier')) return 'classic'
  const mega = /mega-org-([a-z0-9-]+)/i.exec(hint)
  if (mega?.[1]) return `bu-${mega[1].split('-')[0] ?? mega[1]}`
  if (hint.includes('mega-org')) return 'mega'
  return undefined
}

export function listTenantsFromNodes(nodes: ArchNode[]): string[] {
  const set = new Set<string>()
  for (const n of nodes) {
    if (n.tenant) set.add(n.tenant)
  }
  return [...set].sort()
}

export type ArchLayer =
  | 'edge'
  | 'networking'
  | 'compute'
  | 'data'
  | 'messaging'
  | 'identity'

export type ArchNodeKind =
  | 'users'
  | 's3'
  | 'vpc'
  | 'igw'
  | 'nat'
  | 'alb'
  | 'ec2'
  | 'ecs-cluster'
  | 'ecs-service'
  | 'target-group'
  | 'subnet'
  | 'rds'
  | 'sqs'
  | 'iam-role'
  | 'iam-user'
  | 'lambda'
  | 'route53'
  | 'asg'
  /** Aggregated IAM Allow fan-out — one box per role, not N yellow lines */
  | 'iam-allows'

/** Optional detail nodes — hidden until layer toggles (#914). */
export const OPTIONAL_ARCH_KINDS = [
  'ecs-service',
  'target-group',
  'subnet',
] as const satisfies ReadonlyArray<ArchNodeKind>

export type OptionalArchKind = (typeof OPTIONAL_ARCH_KINDS)[number]

export function isOptionalArchKind(
  kind: ArchNodeKind,
): kind is OptionalArchKind {
  return OPTIONAL_ARCH_KINDS.some((k) => k === kind)
}

export type ArchAllowTarget = {
  targetId: string
  targetLabel: string
  service: string
  proof: string
}

/** How we know the edge exists — never invent traffic. */
export type ArchEdgeKind =
  | 'attach'
  | 'route'
  | 'traffic'
  | 'identity'
  | 'allow'

export type ArchEdge = {
  id: string
  from: string
  to: string
  kind: ArchEdgeKind
  /** Human proof, shown in the sheet — e.g. policy statement / TG ARN */
  proof: string
}

export type TopologyGap = {
  id: string
  label: string
  detail: string
}

export type ArchAlertSource =
  | 'iam'
  | 'prowler'
  | 'parliament'
  | 'gap'
  /** Passive static network audits (hairpin / SG / cross-zone / Lab stubs) · #930 */
  | 'reachability'
export type ArchAlertSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical'

/** Finding overlay on a map node (Prowler / Parliament / IAM / gaps / reachability). */
export type ArchNodeAlert = {
  id: string
  source: ArchAlertSource
  severity: ArchAlertSeverity
  title: string
  detail: string
  checkId?: string
  /** What to change to clear the finding; shown under the detail in the drawer. */
  remediation?: string
  nodeId: string
}

/** One NetworkAcl entry (IPv4), flattened for the ephemeral-port check (#925). */
export type ArchNaclEntry = {
  ruleNumber: number
  egress: boolean
  /** `tcp` / `udp` / `icmp` / `-1` (all) / other raw value. */
  protocol: string
  allow: boolean
  cidr: string
  fromPort: number | null
  toPort: number | null
}

/** One SecurityGroup ingress permission, flattened for reachability checks. */
export type ArchSgRule = {
  /** `tcp` / `udp` / `icmp` / `-1` (all) as returned by DescribeSecurityGroups. */
  protocol: string
  fromPort: number | null
  toPort: number | null
  cidrs: string[]
  groups: string[]
  prefixLists: string[]
}

/** One VPC endpoint (interface or gateway), flattened for reachability (#926). */
export type ArchVpcEndpoint = {
  id: string
  type: 'interface' | 'gateway'
  /** Short AWS service name (`s3`, `sqs`, …); the full name for a PrivateLink service. */
  service: string
  /** `com.amazonaws.<region>.<service>` — false for a PrivateLink service. */
  awsService: boolean
  /** Interface endpoints only; null when not reported. */
  privateDns: boolean | null
  subnetIds: string[]
  securityGroupIds: string[]
  /** Ingress of the endpoint SGs; absent when a group was not described. */
  sgIngress?: ArchSgRule[]
  /** Route tables the (gateway) endpoint is associated with. */
  routeTableIds: string[]
  /** Endpoint policy document (raw JSON, #929); absent = AWS default (full access). */
  policyDocument?: string
}

/** Lambda VpcConfig (ListFunctions), flattened for reachability audits (#927). */
export type ArchLambdaVpc = {
  /** Absent when the function configuration did not report it. */
  vpcId?: string
  subnetIds: string[]
  securityGroupIds: string[]
}

/**
 * Facts read from live Describe* calls that Trace Path / reachability audits
 * rely on. Absent field = not read, so detectors skip instead of guessing.
 */
export type ArchReach = {
  securityGroupIds?: string[]
  /** Union of ingress rules across the node's security groups. */
  sgIngress?: ArchSgRule[]
  privateIp?: string
  lbType?: 'application' | 'network' | 'gateway'
  lbScheme?: 'internal' | 'internet-facing'
  lbZones?: string[]
  lbSubnetCidrs?: string[]
  /** Effective LB-level cross-zone (ALB is always on). */
  lbCrossZone?: boolean
  targetType?: string
  tgProtocol?: string
  trafficPort?: number
  /** Number, or `traffic-port`. */
  healthCheckPort?: string
  /** Effective `preserve_client_ip.enabled` (attribute, else the AWS default). */
  preserveClientIp?: boolean
  /** Raw TG attribute: true / false / use_load_balancer_configuration. */
  tgCrossZone?: string
  /** Instance id → DescribeTargetHealth state. */
  targetStates?: Record<string, string>
  natConnectivity?: 'public' | 'private'
  natHasEip?: boolean
  /** Subnet: associated NACL id + its IPv4 rules, ordered by rule number. */
  naclId?: string
  naclEntries?: ArchNaclEntry[]
  /** VPC: endpoints in it (#926); absent when DescribeVpcEndpoints was not read. */
  vpcEndpoints?: ArchVpcEndpoint[]
  /** VPC: subnet id → route table id (association, else main). */
  rtbBySubnet?: Record<string, string>
  /** Lambda: VPC attachment (#927); absent when the function is not in a VPC. */
  lambdaVpc?: ArchLambdaVpc
  /** VPC: DescribeVpcAttribute enableDnsSupport (#929); absent when not read. */
  dnsSupport?: boolean
  /** VPC: DescribeVpcAttribute enableDnsHostnames (#929); absent when not read. */
  dnsHostnames?: boolean
  /** S3 bucket / SQS queue: bucket / queue / endpoint policy verdicts per caller VPC path (#929). */
  policyVerdicts?: ArchPolicyVerdict[]
}

export type ArchNode = {
  id: string
  kind: ArchNodeKind
  layer: ArchLayer
  label: string
  status?: string
  arn?: string
  href?: string
  meta: Array<{ label: string; value: string }>
  vpcId?: string
  az?: string
  band?: 'public' | 'app' | 'data' | 'side'
  /** awsbox:tenant or parsed from crm-tenant-NNNN names */
  tenant?: string
  /** For iam-allows hubs: every identity Allow this role opens */
  allowBreakdown?: ArchAllowTarget[]
  /** Role this iam-allows hub belongs to */
  roleId?: string
  /** Scanner / policy findings for this resource (StackMap-style badges). */
  alerts?: ArchNodeAlert[]
  /** Live network facts for Trace Path / reachability audits. */
  reach?: ArchReach
}

export type TopologySource = 'server-snapshot' | 'client-fanout'

export type AccountTopology = {
  fetchedAt: string
  /** Wall time for LocalEmu fan-out (ms). Budget: ≤250 ideal / ≤500 hard. */
  fetchMs: number
  /** How the IR was assembled (#913 server snapshot vs browser fan-out). */
  source?: TopologySource
  vpcs: Vpc[]
  subnets: Subnet[]
  igws: InternetGateway[]
  nats: NatGateway[]
  routeTables: RouteTable[]
  /** DescribeNetworkAcls; absent when the read failed (a gap is reported). */
  networkAcls?: NetworkAcl[]
  /** DescribeVpcEndpoints; absent when the read failed (a gap is reported). */
  vpcEndpoints?: VpcEndpoint[]
  loadBalancers: LoadBalancer[]
  targetGroups: TargetGroup[]
  clusters: Cluster[]
  services: Service[]
  databases: DBInstance[]
  queues: SqsQueue[]
  buckets: string[]
  roles: Role[]
  iamUsers: User[]
  lambdas: FunctionConfiguration[]
  instances: Instance[]
  hostedZones: HostedZone[]
  zoneRecords: Array<{ zoneId: string; records: ResourceRecordSet[] }>
  autoScalingGroups: AutoScalingGroup[]
  /** TG ARN → registered target instance ids (DescribeTargetHealth) */
  tgTargets: Record<string, string[]>
  /** TG ARN → instance id → DescribeTargetHealth state */
  tgTargetStates: Record<string, Record<string, string>>
  securityGroups: SecurityGroup[]
  /** LB ARN → DescribeTags */
  lbTags: Record<string, Array<{ Key?: string; Value?: string }>>
  /** LB ARN → DescribeLoadBalancerAttributes (absent when not read) */
  lbAttributes: Record<string, Record<string, string>>
  /** TG ARN → DescribeTargetGroupAttributes (absent when not read) */
  tgAttributes: Record<string, Record<string, string>>
  nodes: ArchNode[]
  edges: ArchEdge[]
  gaps: TopologyGap[]
}

type RoleAllows = {
  roleArn: string
  roleName: string
  /** Normalized service keys: s3 | sqs | rds | "*" */
  services: Set<string>
  proofs: string[]
}

let cachedIam: IAMClient | undefined
function iamClient() {
  if (!cachedIam) cachedIam = new IAMClient(emuCreds())
  return cachedIam
}

let cachedLambda: LambdaClient | undefined
function lambdaClient() {
  if (!cachedLambda) cachedLambda = new LambdaClient(emuCreds())
  return cachedLambda
}

/** Interactive console budget — warn when topology fan-out exceeds this. */
export const TOPOLOGY_FETCH_BUDGET_MS = 250
export const TOPOLOGY_FETCH_HARD_MS = 500

function asList(v: string | string[] | undefined): string[] {
  if (!v) return []
  return Array.isArray(v) ? v : [v]
}

function parseIamPolicyDocument(raw: unknown): unknown {
  if (raw == null) return null
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(decodeURIComponent(raw))
  } catch {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }
}

function servicesFromActions(actions: string[]): Set<string> {
  const out = new Set<string>()
  for (const raw of actions) {
    const a = raw.toLowerCase()
    if (a === '*' || a === '*:*') {
      out.add('*')
      continue
    }
    const svc = a.split(':')[0]
    if (svc === 's3' || svc === 'sqs' || svc === 'rds' || svc === 'iam') {
      out.add(svc)
    }
  }
  return out
}

function parsePolicyDocument(doc: unknown, proofs: string[], label: string): Set<string> {
  const services = new Set<string>()
  if (!doc || typeof doc !== 'object') return services
  const record = doc
  const statements = 'Statement' in record ? record.Statement : undefined
  const list = Array.isArray(statements)
    ? statements
    : statements
      ? [statements]
      : []
  for (const stmt of list) {
    if (!stmt || typeof stmt !== 'object') continue
    const effect =
      'Effect' in stmt && typeof stmt.Effect === 'string' ? stmt.Effect : ''
    if (effect.toLowerCase() !== 'allow') continue
    const actions = asList(
      'Action' in stmt && (typeof stmt.Action === 'string' || Array.isArray(stmt.Action))
        ? stmt.Action
        : undefined,
    )
    const resources = asList(
      'Resource' in stmt &&
        (typeof stmt.Resource === 'string' || Array.isArray(stmt.Resource))
        ? stmt.Resource
        : undefined,
    )
    const found = servicesFromActions(actions)
    for (const s of found) services.add(s)
    if (found.size > 0) {
      proofs.push(
        `${label}: Allow ${actions.join(', ')} on ${resources.join(', ') || '*'}`,
      )
    }
  }
  return services
}

async function loadRoleAllows(
  role: Role,
  limit: <T>(fn: () => Promise<T>) => Promise<T>,
  signal?: AbortSignal,
): Promise<RoleAllows | null> {
  const roleName = role.RoleName
  const roleArn = role.Arn
  if (!roleName || !roleArn) return null
  const services = new Set<string>()
  const proofs: string[] = []

  const [inlineSettled, attachedSettled] = await Promise.allSettled([
    limit(() =>
      iamClient().send(
        new ListRolePoliciesCommand({ RoleName: roleName }),
        emuSendOpts(signal),
      ),
    ),
    limit(() =>
      iamClient().send(
        new ListAttachedRolePoliciesCommand({ RoleName: roleName }),
        emuSendOpts(signal),
      ),
    ),
  ])

  if (inlineSettled.status === 'fulfilled' && !signal?.aborted) {
    await Promise.all(
      (inlineSettled.value.PolicyNames ?? []).map(async (policyName) => {
        try {
          const got = await limit(() =>
            iamClient().send(
              new GetRolePolicyCommand({
                RoleName: roleName,
                PolicyName: policyName,
              }),
              emuSendOpts(signal),
            ),
          )
          const doc = parseIamPolicyDocument(got.PolicyDocument)
          for (const s of parsePolicyDocument(
            doc,
            proofs,
            `inline:${policyName}`,
          )) {
            services.add(s)
          }
        } catch {
          /* skip one inline policy */
        }
      }),
    )
  }

  if (attachedSettled.status === 'fulfilled' && !signal?.aborted) {
    await Promise.all(
      (attachedSettled.value.AttachedPolicies ?? []).map(async (p) => {
        if (!p.PolicyArn) return
        const policyArn = p.PolicyArn
        try {
          const meta = await limit(() =>
            iamClient().send(
              new GetPolicyCommand({ PolicyArn: policyArn }),
              emuSendOpts(signal),
            ),
          )
          const ver = meta.Policy?.DefaultVersionId
          if (!ver) return
          const version = await limit(() =>
            iamClient().send(
              new GetPolicyVersionCommand({
                PolicyArn: policyArn,
                VersionId: ver,
              }),
              emuSendOpts(signal),
            ),
          )
          const doc = parseIamPolicyDocument(version.PolicyVersion?.Document)
          for (const s of parsePolicyDocument(
            doc,
            proofs,
            `attached:${p.PolicyName ?? policyArn}`,
          )) {
            services.add(s)
          }
        } catch {
          /* skip one attached policy */
        }
      }),
    )
  }

  return { roleArn, roleName, services, proofs }
}

async function listWorkloadRoles(signal?: AbortSignal): Promise<Role[]> {
  const out = await iamClient().send(
    new ListRolesCommand({ MaxItems: MAX_ROLES }),
    emuSendOpts(signal),
  )
  return out.Roles ?? []
}

function isWorkloadRoleName(name: string): boolean {
  const n = name.toLowerCase()
  // Do not match bare "lambda" / leftover platform roles — only seed-shaped
  // names, or roles attached via taskRole / Lambda Role later.
  return (
    n.includes('task') ||
    n.includes('arch-map') ||
    n.includes('classic-3tier') ||
    n.includes('mega-org') ||
    n.startsWith('crm-') ||
    n.includes('backup') ||
    n.includes('mobile')
  )
}

async function listIamUsersCapped(signal?: AbortSignal): Promise<User[]> {
  const out = await iamClient().send(
    new ListUsersCommand({ MaxItems: MAX_IAM_USERS }),
    emuSendOpts(signal),
  )
  return out.Users ?? []
}

async function listLambdasCapped(
  signal?: AbortSignal,
): Promise<FunctionConfiguration[]> {
  const out = await lambdaClient().send(
    new ListFunctionsCommand({ MaxItems: MAX_LAMBDAS }),
    emuSendOpts(signal),
  )
  return out.Functions ?? []
}

function pickPrimaryVpc(vpcs: Vpc[]): Vpc | undefined {
  const tagged = vpcs.find((v) =>
    v.Tags?.some(
      (t) => t.Key === 'awsbox:architecture-map' && t.Value === '1',
    ),
  )
  if (tagged) return tagged
  const named = vpcs.find((v) =>
    nameTag(v.Tags).toLowerCase().includes('arch-map'),
  )
  if (named) return named
  return vpcs.find((v) => v.IsDefault !== true) ?? vpcs[0]
}

function pushEdge(
  edges: ArchEdge[],
  seen: Set<string>,
  from: string,
  to: string,
  kind: ArchEdgeKind,
  proof: string,
) {
  if (!from || !to || from === to) return
  const id = `${kind}:${from}->${to}`
  if (seen.has(id)) return
  seen.add(id)
  edges.push({ id, from, to, kind, proof })
}

export function buildNodes(
  topo: Omit<
    AccountTopology,
    'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'
  >,
): ArchNode[] {
  const nodes: ArchNode[] = [
    {
      id: 'users',
      kind: 'users',
      layer: 'edge',
      label: 'Internet',
      meta: [
        {
          label: 'Type',
          value: 'Entry marker — only linked when an internet-facing LB exists',
        },
      ],
    },
  ]

  const primary = pickPrimaryVpc(topo.vpcs)

  for (const name of topo.buckets) {
    const tenant = tenantFromTags(undefined, name)
    nodes.push({
      id: `s3:${name}`,
      kind: 's3',
      layer: 'edge',
      label: name,
      href: `/buckets/${encodeURIComponent(name)}`,
      tenant,
      meta: [
        { label: 'Type', value: 'S3 bucket' },
        { label: 'Name', value: name },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  // Show every VPC as a node (honesty: not only the “demo” one)
  for (const vpc of topo.vpcs) {
    if (!vpc.VpcId) continue
    const tenant = tenantFromTags(vpc.Tags, nameTag(vpc.Tags))
    nodes.push({
      id: `vpc:${vpc.VpcId}`,
      kind: 'vpc',
      layer: 'networking',
      label:
        nameTag(vpc.Tags) !== '—'
          ? nameTag(vpc.Tags)
          : vpc.IsDefault
            ? `default ${vpc.VpcId}`
            : vpc.VpcId,
      status: vpc.State,
      href: `/ec2/vpcs/${encodeURIComponent(vpc.VpcId)}`,
      vpcId: vpc.VpcId,
      tenant,
      ...(topo.vpcEndpoints
        ? {
            reach: vpcEndpointReach(
              vpc.VpcId,
              topo.vpcEndpoints,
              topo.routeTables,
              topo.subnets,
              topo.securityGroups,
            ),
          }
        : {}),
      meta: [
        { label: 'Type', value: 'VPC' },
        { label: 'VPC ID', value: vpc.VpcId },
        { label: 'CIDR', value: vpc.CidrBlock ?? '—' },
        { label: 'Default', value: vpc.IsDefault ? 'yes' : 'no' },
        { label: 'State', value: vpc.State ?? '—' },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const igw of topo.igws) {
    const id = igw.InternetGatewayId ?? 'igw'
    const attached = igw.Attachments?.[0]
    const tenant = tenantFromTags(igw.Tags, nameTag(igw.Tags))
    nodes.push({
      id: `igw:${id}`,
      kind: 'igw',
      layer: 'networking',
      label: nameTag(igw.Tags) !== '—' ? nameTag(igw.Tags) : id,
      status: attached?.State,
      vpcId: attached?.VpcId,
      band: 'public',
      tenant,
      meta: [
        { label: 'Type', value: 'Internet Gateway' },
        { label: 'ID', value: id },
        { label: 'VPC', value: attached?.VpcId ?? '—' },
        { label: 'State', value: attached?.State ?? '—' },
      ],
    })
  }

  for (const nat of topo.nats) {
    const id = nat.NatGatewayId ?? 'nat'
    const tenant = tenantFromTags(nat.Tags, nameTag(nat.Tags))
    nodes.push({
      id: `nat:${id}`,
      kind: 'nat',
      layer: 'networking',
      label: nameTag(nat.Tags) !== '—' ? nameTag(nat.Tags) : id,
      status: nat.State,
      vpcId: nat.VpcId,
      tenant,
      az: nat.SubnetId
        ? topo.subnets.find((s) => s.SubnetId === nat.SubnetId)?.AvailabilityZone
        : undefined,
      band: 'public',
      meta: [
        { label: 'Type', value: 'NAT Gateway' },
        { label: 'ID', value: id },
        { label: 'State', value: nat.State ?? '—' },
        { label: 'Subnet', value: nat.SubnetId ?? '—' },
        { label: 'VPC', value: nat.VpcId ?? '—' },
        {
          label: 'Connectivity',
          value: nat.ConnectivityType === 'private' ? 'private' : 'public',
        },
        ...labFromTags(nat.Tags),
      ],
      reach: natReach(nat),
    })
  }

  for (const lb of topo.loadBalancers) {
    const arn = lb.LoadBalancerArn ?? lb.LoadBalancerName ?? 'alb'
    const lbArn = lb.LoadBalancerArn
    const tenant = tenantFromTags(undefined, lb.LoadBalancerName)
    const reach = lbReach(
      lb,
      lbArn ? topo.lbAttributes[lbArn] : undefined,
      topo.securityGroups,
      topo.subnets,
    )
    const crossZoneLabel =
      reach.lbCrossZone === undefined
        ? null
        : reach.lbCrossZone
          ? 'enabled'
          : 'disabled'
    nodes.push({
      id: `alb:${arn}`,
      kind: 'alb',
      layer: 'networking',
      label: lb.LoadBalancerName ?? arn,
      status: lb.State?.Code,
      arn: lb.LoadBalancerArn,
      href: '/ec2/load-balancers',
      vpcId: lb.VpcId,
      band: 'public',
      tenant,
      reach,
      meta: [
        { label: 'Type', value: `${lb.Type ?? 'application'} load balancer` },
        { label: 'Name', value: lb.LoadBalancerName ?? '—' },
        { label: 'DNS', value: lb.DNSName ?? '—' },
        { label: 'Scheme', value: lb.Scheme ?? '—' },
        { label: 'State', value: lb.State?.Code ?? '—' },
        { label: 'VPC', value: lb.VpcId ?? '—' },
        ...(lb.SecurityGroups && lb.SecurityGroups.length > 0
          ? [
              {
                label: 'Security groups',
                value: lb.SecurityGroups.join(', '),
              },
            ]
          : []),
        ...(lb.AvailabilityZones && lb.AvailabilityZones.length > 0
          ? [
              {
                label: 'Availability zones',
                value: lb.AvailabilityZones.map(
                  (z) => z.ZoneName ?? z.SubnetId ?? '',
                )
                  .filter(Boolean)
                  .join(', '),
              },
            ]
          : []),
        ...(lbArn ? labFromTags(topo.lbTags[lbArn]) : []),
        ...(crossZoneLabel
          ? [{ label: 'Cross-zone load balancing', value: crossZoneLabel }]
          : []),
      ],
    })
  }

  for (const tg of topo.targetGroups) {
    const arn = tg.TargetGroupArn
    if (!arn) continue
    const label = tg.TargetGroupName ?? arn
    const tenant = tenantFromTags(undefined, label)
    const reach = tgReach(tg, topo.tgAttributes[arn], topo.tgTargetStates[arn])
    nodes.push({
      id: `tg:${arn}`,
      kind: 'target-group',
      layer: 'networking',
      label,
      arn,
      href: '/ec2/load-balancers',
      vpcId: tg.VpcId,
      band: 'public',
      tenant,
      reach,
      meta: [
        { label: 'Type', value: 'Target group' },
        { label: 'Name', value: label },
        { label: 'Protocol', value: tg.Protocol ?? '—' },
        { label: 'Port', value: String(tg.Port ?? '—') },
        { label: 'Target type', value: tg.TargetType ?? '—' },
        ...(reach.preserveClientIp === undefined
          ? []
          : [
              {
                label: 'Preserve client IP',
                value: reach.preserveClientIp ? 'true' : 'false',
              },
            ]),
        { label: 'VPC', value: tg.VpcId ?? '—' },
        {
          label: 'Load balancers',
          value: String(tg.LoadBalancerArns?.length ?? 0),
        },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const subnet of topo.subnets) {
    const id = subnet.SubnetId
    if (!id) continue
    const label = nameTag(subnet.Tags) !== '—' ? nameTag(subnet.Tags) : id
    const tenant = tenantFromTags(subnet.Tags, label)
    const mapPublic = subnet.MapPublicIpOnLaunch === true
    const namedPublic = subnetNamedPublic(label, subnet.Tags)
    const defaultRoute = subnetDefaultRouteTarget(
      id,
      subnet.VpcId,
      topo.routeTables,
    )
    const looksPublic = mapPublic || namedPublic
    const nacl = naclReach(id, topo.networkAcls)
    nodes.push({
      id: `subnet:${id}`,
      kind: 'subnet',
      layer: 'networking',
      label,
      status: subnet.State,
      href: subnet.VpcId
        ? `/ec2/vpcs/${encodeURIComponent(subnet.VpcId)}`
        : '/ec2/vpcs',
      vpcId: subnet.VpcId,
      az: subnet.AvailabilityZone,
      band: looksPublic ? 'public' : 'app',
      tenant,
      ...(nacl.naclEntries ? { reach: nacl } : {}),
      meta: [
        { label: 'Type', value: 'Subnet' },
        { label: 'Subnet ID', value: id },
        { label: 'CIDR', value: subnet.CidrBlock ?? '—' },
        { label: 'AZ', value: subnet.AvailabilityZone ?? '—' },
        { label: 'VPC', value: subnet.VpcId ?? '—' },
        { label: 'Map public IP', value: mapPublic ? 'yes' : 'no' },
        { label: 'Named public', value: namedPublic ? 'yes' : 'no' },
        { label: 'Default route', value: defaultRoute },
        ...(nacl.naclId ? [{ label: 'Network ACL', value: nacl.naclId }] : []),
        {
          label: 'Free IPs',
          value:
            subnet.AvailableIpAddressCount === undefined
              ? '—'
              : String(subnet.AvailableIpAddressCount),
        },
        { label: 'State', value: subnet.State ?? '—' },
        ...labFromTags(subnet.Tags),
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const inst of topo.instances) {
    const id = inst.InstanceId
    if (!id) continue
    const state = inst.State?.Name
    if (state === 'terminated' || state === 'shutting-down') continue
    const label = nameTag(inst.Tags) ?? id
    const tenant = tenantFromTags(inst.Tags, label)
    nodes.push({
      id: `ec2:${id}`,
      kind: 'ec2',
      layer: 'compute',
      label,
      status: state,
      arn: undefined,
      href: `/ec2/instances/${encodeURIComponent(id)}`,
      vpcId: inst.VpcId,
      az: inst.Placement?.AvailabilityZone,
      band: 'public',
      tenant,
      reach: ec2Reach(inst, topo.securityGroups),
      meta: [
        { label: 'Type', value: 'EC2 instance' },
        { label: 'ID', value: id },
        { label: 'State', value: state ?? '—' },
        { label: 'Instance type', value: inst.InstanceType ?? '—' },
        { label: 'Private IP', value: inst.PrivateIpAddress ?? '—' },
        {
          label: 'Public IP',
          value: inst.PublicIpAddress?.trim() ? inst.PublicIpAddress : '—',
        },
        { label: 'Subnet', value: inst.SubnetId ?? '—' },
        { label: 'VPC', value: inst.VpcId ?? '—' },
        ...(inst.Placement?.AvailabilityZone
          ? [{ label: 'AZ', value: inst.Placement.AvailabilityZone }]
          : []),
        ...(inst.SecurityGroups && inst.SecurityGroups.length > 0
          ? [
              {
                label: 'Security groups',
                value: inst.SecurityGroups.map(
                  (g) => g.GroupId ?? g.GroupName ?? '',
                )
                  .filter(Boolean)
                  .join(', '),
              },
            ]
          : []),
        ...labFromTags(inst.Tags),
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const cluster of topo.clusters) {
    const name = cluster.clusterName ?? cluster.clusterArn ?? 'cluster'
    const svcCount = topo.services.filter(
      (s) =>
        (s.clusterArn ?? '').endsWith(`/${name}`) ||
        s.clusterArn === cluster.clusterArn,
    ).length
    const running = cluster.runningTasksCount ?? 0
    // Orphan inactive bridge clusters clutter the classic / platform story
    if (
      (cluster.status === 'INACTIVE' || cluster.status === 'inactive') &&
      running === 0 &&
      svcCount === 0
    ) {
      continue
    }
    const tenant = tenantFromTags(undefined, name)
    nodes.push({
      id: `ecs:${name}`,
      kind: 'ecs-cluster',
      layer: 'compute',
      label: name,
      status: cluster.status,
      arn: cluster.clusterArn,
      href: `/ecs/clusters/${encodeURIComponent(name)}`,
      band: 'app',
      tenant,
      meta: [
        { label: 'Type', value: 'ECS cluster' },
        { label: 'Name', value: name },
        { label: 'Status', value: cluster.status ?? '—' },
        {
          label: 'Running tasks',
          value: String(running),
        },
        {
          label: 'Services',
          value: String(svcCount),
        },
      ],
    })
  }

  for (const svc of topo.services) {
    const name = svc.serviceName
    if (!name) continue
    const clusterName =
      svc.clusterArn?.split('/').pop() ??
      topo.clusters.find((c) => c.clusterArn === svc.clusterArn)?.clusterName
    if (!clusterName) continue
    // Skip services whose cluster was filtered as inactive orphan
    if (!nodes.some((n) => n.id === `ecs:${clusterName}`)) continue
    const tenant = tenantFromTags(undefined, name)
    const subnetIds =
      svc.networkConfiguration?.awsvpcConfiguration?.subnets ?? []
    let serviceVpcId: string | undefined
    for (const sid of subnetIds) {
      const hit = topo.subnets.find((s) => s.SubnetId === sid)?.VpcId
      if (hit) {
        serviceVpcId = hit
        break
      }
    }
    const launch =
      svc.launchType ??
      svc.capacityProviderStrategy?.[0]?.capacityProvider ??
      '—'
    nodes.push({
      id: `ecs-svc:${clusterName}/${name}`,
      kind: 'ecs-service',
      layer: 'compute',
      label: name,
      status: svc.status,
      arn: svc.serviceArn,
      href: `/ecs/clusters/${encodeURIComponent(clusterName)}`,
      band: 'app',
      tenant,
      vpcId: serviceVpcId,
      meta: [
        { label: 'Type', value: 'ECS service' },
        { label: 'Name', value: name },
        { label: 'Cluster', value: clusterName },
        { label: 'Status', value: svc.status ?? '—' },
        {
          label: 'Desired / running',
          value: `${svc.desiredCount ?? '—'} / ${svc.runningCount ?? '—'}`,
        },
        {
          label: 'Launch type',
          value: launch,
        },
        {
          label: 'Subnets',
          value: subnetIds.length > 0 ? subnetIds.join(', ') : '—',
        },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const fn of topo.lambdas) {
    const name = fn.FunctionName ?? 'lambda'
    const tenant = tenantFromTags(undefined, name)
    const lambdaVpc = lambdaVpcReach(fn)
    nodes.push({
      id: `lambda:${name}`,
      kind: 'lambda',
      layer: 'compute',
      label: name,
      status: fn.State ?? 'Active',
      arn: fn.FunctionArn,
      href: `/lambda/functions/${encodeURIComponent(name)}`,
      band: 'app',
      tenant,
      ...(lambdaVpc ? { reach: { lambdaVpc } } : {}),
      meta: [
        { label: 'Type', value: 'Lambda function' },
        { label: 'Name', value: name },
        { label: 'Runtime', value: fn.Runtime ?? '—' },
        ...(lambdaVpc
          ? [
              { label: 'VPC subnets', value: lambdaVpc.subnetIds.join(', ') },
              {
                label: 'VPC security groups',
                value: lambdaVpc.securityGroupIds.join(', ') || '—',
              },
            ]
          : []),
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const db of topo.databases) {
    const id = db.DBInstanceIdentifier ?? 'db'
    const tenant = tenantFromTags(db.TagList, id)
    nodes.push({
      id: `rds:${id}`,
      kind: 'rds',
      layer: 'data',
      label: id,
      status: db.DBInstanceStatus,
      arn: db.DBInstanceArn,
      href: `/rds/databases/${encodeURIComponent(id)}`,
      vpcId: db.DBSubnetGroup?.VpcId,
      band: 'data',
      tenant,
      meta: [
        { label: 'Type', value: `RDS ${db.Engine ?? 'database'}` },
        { label: 'Identifier', value: id },
        { label: 'Class', value: db.DBInstanceClass ?? '—' },
        { label: 'Status', value: db.DBInstanceStatus ?? '—' },
        { label: 'Engine', value: db.Engine ?? '—' },
        { label: 'VPC', value: db.DBSubnetGroup?.VpcId ?? '—' },
        {
          label: 'Publicly accessible',
          value: db.PubliclyAccessible ? 'yes' : 'no',
        },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const q of topo.queues) {
    const tenant = tenantFromTags(undefined, q.name)
    nodes.push({
      id: `sqs:${q.url}`,
      kind: 'sqs',
      layer: 'messaging',
      label: q.name,
      arn: q.arn,
      band: 'side',
      tenant,
      meta: [
        { label: 'Type', value: 'SQS queue' },
        { label: 'Name', value: q.name },
        { label: 'URL', value: q.url },
        { label: 'ARN', value: q.arn ?? '—' },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const role of topo.roles) {
    const name = role.RoleName ?? 'role'
    const tenant = tenantFromTags(role.Tags, name)
    nodes.push({
      id: `role:${name}`,
      kind: 'iam-role',
      layer: 'identity',
      label: name,
      arn: role.Arn,
      band: 'side',
      tenant,
      meta: [
        { label: 'Type', value: 'IAM role' },
        { label: 'Name', value: name },
        { label: 'ARN', value: role.Arn ?? '—' },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const user of topo.iamUsers) {
    const name = user.UserName ?? 'user'
    const tenant = tenantFromTags(user.Tags, name)
    nodes.push({
      id: `iam-user:${name}`,
      kind: 'iam-user',
      layer: 'identity',
      label: name,
      arn: user.Arn,
      band: 'side',
      tenant,
      href: '/iam',
      meta: [
        { label: 'Type', value: 'IAM user (staff sample)' },
        { label: 'Name', value: name },
        { label: 'ARN', value: user.Arn ?? '—' },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const zone of topo.hostedZones) {
    const rawId = zone.Id ?? ''
    const zoneId = rawId.replace(/^\/hostedzone\//, '')
    if (!zoneId) continue
    const name = (zone.Name ?? zoneId).replace(/\.$/, '')
    const tenant = tenantFromTags(undefined, name)
    nodes.push({
      id: `r53:${zoneId}`,
      kind: 'route53',
      layer: 'edge',
      label: name,
      tenant,
      meta: [
        { label: 'Type', value: 'Route 53 hosted zone' },
        { label: 'Name', value: name },
        { label: 'Zone ID', value: zoneId },
        {
          label: 'Private',
          value: zone.Config?.PrivateZone ? 'yes' : 'no',
        },
        {
          label: 'Record sets',
          value: String(zone.ResourceRecordSetCount ?? '—'),
        },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  for (const asg of topo.autoScalingGroups) {
    const name = asg.AutoScalingGroupName
    if (!name) continue
    const tags = (asg.Tags ?? []).map((t) => ({
      Key: t.Key,
      Value: t.Value,
    }))
    const tenant = tenantFromTags(tags, name)
    const subnetIds = (asg.VPCZoneIdentifier ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const vpcId = topo.subnets.find(
      (s) => s.SubnetId && subnetIds.includes(s.SubnetId),
    )?.VpcId
    nodes.push({
      id: `asg:${name}`,
      kind: 'asg',
      layer: 'compute',
      label: name,
      arn: asg.AutoScalingGroupARN,
      vpcId,
      band: name.includes('web') ? 'public' : 'app',
      tenant,
      meta: [
        { label: 'Type', value: 'Auto Scaling group' },
        { label: 'Name', value: name },
        {
          label: 'Desired / min / max',
          value: `${asg.DesiredCapacity ?? '—'} / ${asg.MinSize ?? '—'} / ${asg.MaxSize ?? '—'}`,
        },
        {
          label: 'Instances',
          value: String(asg.Instances?.length ?? 0),
        },
        {
          label: 'Target groups',
          value: String(asg.TargetGroupARNs?.length ?? 0),
        },
        ...(tenant ? [{ label: 'Tenant', value: tenant }] : []),
      ],
    })
  }

  void primary
  return nodes
}

export function buildEdges(
  topo: Omit<
    AccountTopology,
    'nodes' | 'edges' | 'gaps' | 'fetchedAt' | 'fetchMs'
  >,
  nodes: ArchNode[],
  roleAllows: RoleAllows[],
): { edges: ArchEdge[]; gaps: TopologyGap[] } {
  const edges: ArchEdge[] = []
  const seen = new Set<string>()
  const gaps: TopologyGap[] = []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const has = (id: string) => byId.has(id)

  // IGW attachments
  for (const igw of topo.igws) {
    const igwId = igw.InternetGatewayId
    if (!igwId) continue
    for (const att of igw.Attachments ?? []) {
      if (!att.VpcId) continue
      const from = `igw:${igwId}`
      const to = `vpc:${att.VpcId}`
      if (has(from) && has(to)) {
        pushEdge(
          edges,
          seen,
          from,
          to,
          'attach',
          `IGW attachment state=${att.State ?? 'unknown'}`,
        )
      }
    }
  }

  // NAT → VPC / subnet
  for (const nat of topo.nats) {
    if (!nat.NatGatewayId || !nat.VpcId) continue
    const from = `nat:${nat.NatGatewayId}`
    const to = `vpc:${nat.VpcId}`
    if (has(from) && has(to)) {
      pushEdge(
        edges,
        seen,
        from,
        to,
        'attach',
        `NAT Gateway in VPC ${nat.VpcId} (subnet ${nat.SubnetId ?? '—'})`,
      )
    }
    if (nat.SubnetId) {
      const sn = `subnet:${nat.SubnetId}`
      if (has(from) && has(sn)) {
        pushEdge(
          edges,
          seen,
          from,
          sn,
          'attach',
          `NAT Gateway SubnetId=${nat.SubnetId}`,
        )
      }
    }
  }

  // Subnet → VPC
  for (const subnet of topo.subnets) {
    if (!subnet.SubnetId || !subnet.VpcId) continue
    const from = `subnet:${subnet.SubnetId}`
    const to = `vpc:${subnet.VpcId}`
    if (has(from) && has(to)) {
      pushEdge(
        edges,
        seen,
        from,
        to,
        'attach',
        `Subnet ${subnet.SubnetId} in VPC ${subnet.VpcId}`,
      )
    }
  }

  // EC2 → subnet
  for (const inst of topo.instances) {
    const iid = inst.InstanceId
    if (!iid || !inst.SubnetId) continue
    const from = `ec2:${iid}`
    const to = `subnet:${inst.SubnetId}`
    if (has(from) && has(to)) {
      pushEdge(
        edges,
        seen,
        from,
        to,
        'attach',
        `EC2 instance SubnetId=${inst.SubnetId}`,
      )
    }
  }

  // ALB → VPC; Internet → ALB when internet-facing and no R53 alias already fronts it
  const albDnsFrontedByR53 = new Set<string>()
  const lbDnsLookup = new Map(
    topo.loadBalancers
      .filter((lb) => lb.DNSName && lb.LoadBalancerArn)
      .map((lb) => [lb.DNSName!.toLowerCase().replace(/\.$/, ''), lb.LoadBalancerArn!]),
  )
  for (const zr of topo.zoneRecords) {
    for (const rr of zr.records) {
      if (rr.Type === 'NS' || rr.Type === 'SOA') continue
      const vals: string[] = []
      if (rr.AliasTarget?.DNSName) vals.push(rr.AliasTarget.DNSName)
      for (const rec of rr.ResourceRecords ?? []) {
        if (rec.Value) vals.push(rec.Value)
      }
      for (const raw of vals) {
        const val = raw.toLowerCase().replace(/\.$/, '')
        for (const [dns, arn] of lbDnsLookup) {
          if (val === dns || val.includes(dns)) albDnsFrontedByR53.add(arn)
        }
      }
    }
  }

  for (const lb of topo.loadBalancers) {
    const arn = lb.LoadBalancerArn
    if (!arn) continue
    const albId = `alb:${arn}`
    if (lb.VpcId && has(albId) && has(`vpc:${lb.VpcId}`)) {
      pushEdge(
        edges,
        seen,
        albId,
        `vpc:${lb.VpcId}`,
        'attach',
        `Load balancer VpcId=${lb.VpcId}`,
      )
    }
    if (
      lb.Scheme === 'internet-facing' &&
      has('users') &&
      has(albId) &&
      !albDnsFrontedByR53.has(arn)
    ) {
      pushEdge(
        edges,
        seen,
        'users',
        albId,
        'traffic',
        `ALB Scheme=internet-facing (public entry)`,
      )
    }
  }

  // Default route → IGW / NAT (VPC-level + per-subnet via RTB associations, #924)
  for (const rtb of topo.routeTables) {
    for (const route of rtb.Routes ?? []) {
      if (route.DestinationCidrBlock !== '0.0.0.0/0') continue
      if (route.State === 'blackhole') continue
      const gwTarget = route.GatewayId?.startsWith('igw-')
        ? `igw:${route.GatewayId}`
        : route.NatGatewayId
          ? `nat:${route.NatGatewayId}`
          : null
      if (!gwTarget || !has(gwTarget)) continue
      const vpcId = rtb.VpcId
      if (vpcId && has(`vpc:${vpcId}`)) {
        pushEdge(
          edges,
          seen,
          `vpc:${vpcId}`,
          gwTarget,
          'route',
          `Route table ${rtb.RouteTableId}: 0.0.0.0/0 → ${route.GatewayId ?? route.NatGatewayId}`,
        )
      }
      const assocSubnets = (rtb.Associations ?? [])
        .map((a) => a.SubnetId)
        .filter((sid): sid is string => Boolean(sid))
      // Main RTB covers subnets without an explicit association.
      const isMain = (rtb.Associations ?? []).some((a) => a.Main === true)
      const covered = new Set(assocSubnets)
      if (isMain && vpcId) {
        for (const sn of topo.subnets) {
          if (sn.VpcId !== vpcId || !sn.SubnetId) continue
          const hasOwn = topo.routeTables.some((other) =>
            (other.Associations ?? []).some(
              (a) => a.SubnetId === sn.SubnetId,
            ),
          )
          if (!hasOwn) covered.add(sn.SubnetId)
        }
      }
      for (const sid of covered) {
        const snNode = `subnet:${sid}`
        if (has(snNode)) {
          pushEdge(
            edges,
            seen,
            snNode,
            gwTarget,
            'route',
            `Subnet ${sid} RTB ${rtb.RouteTableId}: 0.0.0.0/0 → ${route.GatewayId ?? route.NatGatewayId}`,
          )
        }
      }
    }
  }

  // ALB → TG → ECS service → cluster (keep ALB→cluster short-circuit for toggles off)
  const tgByArn = new Map(
    topo.targetGroups
      .filter((t) => t.TargetGroupArn)
      .map((t) => [t.TargetGroupArn!, t]),
  )

  // LB → TG whenever DescribeTargetGroups lists the attachment
  for (const tg of topo.targetGroups) {
    const tgArn = tg.TargetGroupArn
    if (!tgArn) continue
    const tgId = `tg:${tgArn}`
    if (!has(tgId)) continue
    for (const lbArn of tg.LoadBalancerArns ?? []) {
      const albId = `alb:${lbArn}`
      if (has(albId)) {
        pushEdge(
          edges,
          seen,
          albId,
          tgId,
          'traffic',
          `Listener forward → target group ${tg.TargetGroupName ?? tgArn}`,
        )
      }
    }
  }

  for (const svc of topo.services) {
    const clusterName =
      svc.clusterArn?.split('/').pop() ??
      nodes.find(
        (n) =>
          n.kind === 'ecs-cluster' &&
          (n.arn === svc.clusterArn || n.label === svc.clusterArn),
      )?.label
    if (!clusterName) continue
    const ecsId = `ecs:${clusterName}`
    if (!has(ecsId)) continue
    const svcName = svc.serviceName ?? 'service'
    const svcId = `ecs-svc:${clusterName}/${svcName}`

    if (has(svcId)) {
      pushEdge(
        edges,
        seen,
        svcId,
        ecsId,
        'attach',
        `ECS service ${svcName} on cluster ${clusterName}`,
      )
      for (const subnetId of svc.networkConfiguration?.awsvpcConfiguration
        ?.subnets ?? []) {
        const sn = `subnet:${subnetId}`
        if (has(sn)) {
          pushEdge(
            edges,
            seen,
            svcId,
            sn,
            'attach',
            `ECS service ${svcName} awsvpc subnet ${subnetId}`,
          )
        }
      }
    }

    for (const lbRef of svc.loadBalancers ?? []) {
      const tgArn = lbRef.targetGroupArn
      if (!tgArn) continue
      const tg = tgByArn.get(tgArn)
      const tgId = `tg:${tgArn}`
      const lbArns = tg?.LoadBalancerArns ?? []
      if (has(tgId) && has(svcId)) {
        pushEdge(
          edges,
          seen,
          tgId,
          svcId,
          'traffic',
          `ECS service ${svcName} → target group ${tg?.TargetGroupName ?? tgArn}`,
        )
      }
      for (const lbArn of lbArns) {
        const albId = `alb:${lbArn}`
        if (has(albId)) {
          // Short-circuit when TG / service layers are hidden (#914)
          pushEdge(
            edges,
            seen,
            albId,
            ecsId,
            'traffic',
            `ECS service ${svcName} → target group ${tg?.TargetGroupName ?? tgArn}`,
          )
        }
      }
      if (lbArns.length === 0) {
        gaps.push({
          id: `tg-unattached:${tgArn}`,
          label: 'Target group not on a load balancer',
          detail: `Service ${svcName} references ${tgArn}, but DescribeTargetGroups listed no LoadBalancerArns`,
        })
      }
    }
  }

  // ALB → EC2 via DescribeTargetHealth (+ TG hop when toggled)
  for (const [tgArn, instanceIds] of Object.entries(topo.tgTargets)) {
    const tg = tgByArn.get(tgArn)
    const tgId = `tg:${tgArn}`
    const lbArns = tg?.LoadBalancerArns ?? []
    for (const lbArn of lbArns) {
      const albId = `alb:${lbArn}`
      if (!has(albId)) continue
      for (const iid of instanceIds) {
        const ec2Id = `ec2:${iid}`
        if (!has(ec2Id)) continue
        if (has(tgId)) {
          pushEdge(
            edges,
            seen,
            tgId,
            ec2Id,
            'traffic',
            `Target group ${tg?.TargetGroupName ?? tgArn} registers ${iid}`,
          )
        }
        pushEdge(
          edges,
          seen,
          albId,
          ec2Id,
          'traffic',
          `Target group ${tg?.TargetGroupName ?? tgArn} registers ${iid}`,
        )
      }
    }
  }

  // ASG → EC2 members; ASG ↔ TG ↔ ALB
  for (const asg of topo.autoScalingGroups) {
    const name = asg.AutoScalingGroupName
    if (!name) continue
    const asgId = `asg:${name}`
    if (!has(asgId)) continue
    for (const inst of asg.Instances ?? []) {
      const iid = inst.InstanceId
      if (!iid) continue
      const ec2Id = `ec2:${iid}`
      if (has(ec2Id)) {
        pushEdge(
          edges,
          seen,
          asgId,
          ec2Id,
          'attach',
          `ASG ${name} InstanceId=${iid} LifecycleState=${inst.LifecycleState ?? '—'}`,
        )
      }
    }
    const subnetIds = (asg.VPCZoneIdentifier ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const subnetId of subnetIds) {
      const sn = `subnet:${subnetId}`
      if (has(sn)) {
        pushEdge(
          edges,
          seen,
          asgId,
          sn,
          'attach',
          `ASG ${name} VPCZoneIdentifier includes ${subnetId}`,
        )
      }
    }
    for (const tgArn of asg.TargetGroupARNs ?? []) {
      const tg = tgByArn.get(tgArn)
      const tgId = `tg:${tgArn}`
      if (has(tgId)) {
        pushEdge(
          edges,
          seen,
          tgId,
          asgId,
          'traffic',
          `ASG ${name} TargetGroupARNs → ${tg?.TargetGroupName ?? tgArn}`,
        )
      }
      for (const lbArn of tg?.LoadBalancerArns ?? []) {
        const albId = `alb:${lbArn}`
        if (has(albId)) {
          pushEdge(
            edges,
            seen,
            albId,
            asgId,
            'traffic',
            `ASG ${name} TargetGroupARNs → ${tg?.TargetGroupName ?? tgArn}`,
          )
        }
      }
    }
  }

  // Route 53 → ALB / S3 from alias / CNAME records; Users → R53
  const lbByDns = new Map(
    topo.loadBalancers
      .filter((lb) => lb.DNSName && lb.LoadBalancerArn)
      .map((lb) => [lb.DNSName!.toLowerCase().replace(/\.$/, ''), lb]),
  )
  for (const zr of topo.zoneRecords) {
    const r53Id = `r53:${zr.zoneId}`
    if (!has(r53Id)) continue
    if (has('users')) {
      pushEdge(
        edges,
        seen,
        'users',
        r53Id,
        'traffic',
        `Public DNS entry via hosted zone ${zr.zoneId}`,
      )
    }
    for (const rr of zr.records) {
      if (rr.Type === 'NS' || rr.Type === 'SOA') continue
      const aliasDns = rr.AliasTarget?.DNSName?.toLowerCase().replace(/\.$/, '')
      if (aliasDns) {
        for (const [dns, lb] of lbByDns) {
          if (aliasDns === dns || aliasDns.endsWith(`.${dns}`) || dns.endsWith(`.${aliasDns}`)) {
            const albId = `alb:${lb.LoadBalancerArn}`
            if (has(albId)) {
              pushEdge(
                edges,
                seen,
                r53Id,
                albId,
                'traffic',
                `R53 ${rr.Name} ${rr.Type} alias → ${lb.DNSName}`,
              )
            }
          }
        }
      }
      for (const rec of rr.ResourceRecords ?? []) {
        const val = (rec.Value ?? '').toLowerCase().replace(/\.$/, '')
        if (!val) continue
        for (const [dns, lb] of lbByDns) {
          if (val === dns || val.includes(dns)) {
            const albId = `alb:${lb.LoadBalancerArn}`
            if (has(albId)) {
              pushEdge(
                edges,
                seen,
                r53Id,
                albId,
                'traffic',
                `R53 ${rr.Name} ${rr.Type} → ${rec.Value}`,
              )
            }
          }
        }
        const bucketMatch = /^([a-z0-9.-]+)\.s3[.-]/.exec(val)
        if (bucketMatch) {
          const bid = `s3:${bucketMatch[1]}`
          if (has(bid)) {
            pushEdge(
              edges,
              seen,
              r53Id,
              bid,
              'traffic',
              `R53 ${rr.Name} ${rr.Type} → ${rec.Value}`,
            )
          }
        }
      }
    }
  }

  // Role Allow → hub box + edges to real targets (tenant-scoped so org seed
  // does not spray every role onto every account bucket).
  for (const allow of roleAllows) {
    const roleId = `role:${allow.roleName}`
    if (!has(roleId)) continue

    const proof = allow.proofs[0] ?? 'IAM Allow'
    const star = allow.services.has('*')
    const breakdown: ArchAllowTarget[] = []
    const roleNode = byId.get(roleId)
    const roleTenant = roleNode?.tenant

    const pushTargets = (service: string, kind: ArchNodeKind) => {
      for (const n of nodes.filter((x) => x.kind === kind)) {
        if (roleTenant) {
          if (!n.tenant || n.tenant !== roleTenant) continue
        }
        breakdown.push({
          targetId: n.id,
          targetLabel: n.label,
          service,
          proof,
        })
      }
    }

    if (star || allow.services.has('s3')) pushTargets('s3', 's3')
    if (star || allow.services.has('sqs')) pushTargets('sqs', 'sqs')
    if (star || allow.services.has('rds')) pushTargets('rds', 'rds')

    if (breakdown.length === 0) {
      gaps.push({
        id: `role-no-allows:${allow.roleName}`,
        label: `Role ${allow.roleName} has no parsed Allow actions`,
        detail:
          'No inline/attached Allow we could map to S3/SQS/RDS — either empty or actions outside that set',
      })
      continue
    }

    const byService = new Map<string, number>()
    for (const b of breakdown) {
      byService.set(b.service, (byService.get(b.service) ?? 0) + 1)
    }
    const summary = [...byService.entries()]
      .map(([svc, n]) => `${svc}×${n}`)
      .join(', ')

    const hubId = `iam-allows:${allow.roleName}`
    nodes.push({
      id: hubId,
      kind: 'iam-allows',
      layer: 'identity',
      label: `IAM Allows (${breakdown.length})`,
      band: 'side',
      tenant: roleNode?.tenant,
      roleId,
      allowBreakdown: breakdown,
      meta: [
        { label: 'Type', value: 'IAM Allow hub' },
        { label: 'Role', value: allow.roleName },
        { label: 'Targets', value: summary },
        { label: 'Count', value: String(breakdown.length) },
        ...(star
          ? [{ label: 'Wildcard', value: 'Action:* (allow.services has *)' }]
          : []),
        {
          label: 'Note',
          value: roleTenant
            ? `Scoped to tenant ${roleTenant} — lines go to each target`
            : 'Lines go to each Allow target on the map',
        },
        ...allow.proofs.slice(0, 3).map((p, i) => ({
          label: i === 0 ? 'Proof' : `Proof ${i + 1}`,
          value: p,
        })),
      ],
    })
    byId.set(hubId, nodes[nodes.length - 1]!)

    pushEdge(
      edges,
      seen,
      roleId,
      hubId,
      'allow',
      `${breakdown.length} resources via IAM Allow (${summary})`,
    )
    for (const b of breakdown) {
      if (!has(b.targetId)) continue
      pushEdge(
        edges,
        seen,
        hubId,
        b.targetId,
        'allow',
        `${allow.roleName} → ${b.targetLabel} (${b.service}): ${b.proof}`,
      )
    }
  }

  // Same-VPC RDS + ECS without IAM/SG proof → gap, not a fake arrow
  for (const db of topo.databases) {
    const vpcId = db.DBSubnetGroup?.VpcId
    if (!vpcId) continue
    const ecsInStory = nodes.filter((n) => n.kind === 'ecs-cluster')
    if (ecsInStory.length === 0) continue
    const rdsId = `rds:${db.DBInstanceIdentifier}`
    const hasAllow = nodes.some(
      (n) =>
        n.kind === 'iam-allows' &&
        n.allowBreakdown?.some((b) => b.targetId === rdsId),
    )
    if (!hasAllow) {
      gaps.push({
        id: `rds-path:${db.DBInstanceIdentifier}`,
        label: `No proven compute→${db.DBInstanceIdentifier} path`,
        detail:
          'RDS shares account/VPC space with ECS nodes, but there is no IAM Allow (or SG peer — not mapped yet) proving access. Not drawn as traffic.',
      })
    }
  }

  // SQS with no role Allow and no event source mapped
  for (const q of topo.queues) {
    const qid = `sqs:${q.url}`
    const linked =
      edges.some((e) => e.to === qid || e.from === qid) ||
      nodes.some(
        (n) =>
          n.kind === 'iam-allows' &&
          n.allowBreakdown?.some((b) => b.targetId === qid),
      )
    if (!linked) {
      gaps.push({
        id: `sqs-orphan:${q.name}`,
        label: `Queue ${q.name} has no proven producer/consumer edge`,
        detail:
          'No IAM Allow from a role on the map, and event-source mappings are not read yet',
      })
    }
  }

  gaps.push({
    id: 'gap-sg',
    label: 'Security group peer rules not on the map yet',
    detail:
      'SG ingress from another SG / CIDR can open paths the happy-path diagram omits — next honesty layer',
  })
  gaps.push({
    id: 'gap-resource-policies',
    label: 'Resource policies (S3 bucket / SQS / RDS) not parsed yet',
    detail:
      'Identity policy Allows are shown; resource-based policies can add more principals',
  })

  return { edges, gaps }
}

async function enrichServicesAndRoles(
  clusters: Cluster[],
  roles: Role[],
  limit: <T>(fn: () => Promise<T>) => Promise<T>,
  signal?: AbortSignal,
): Promise<{
  services: Service[]
  roleAllows: RoleAllows[]
  taskRoleEdges: Array<{ clusterName: string; roleArn: string; proof: string }>
}> {
  const taskRoleEdges: Array<{
    clusterName: string
    roleArn: string
    proof: string
  }> = []

  const perCluster = await Promise.all(
    clusters.map(async (cluster): Promise<Service[]> => {
      const name = cluster.clusterName
      if (!name) return []
      const arns = await limit(() => listServiceArns(name, signal))
      if (arns.length === 0) return []
      const described = await limit(() => describeServices(name, arns, signal))
      await Promise.all(
        described.map(async (svc) => {
          const tdName = svc.taskDefinition
          if (!tdName) return
          try {
            const td = await limit(() => describeTaskDefinition(tdName, signal))
            const proofs: Array<{ arn?: string; which: string }> = [
              { arn: td?.taskRoleArn, which: 'taskRoleArn' },
              { arn: td?.executionRoleArn, which: 'executionRoleArn' },
            ]
            for (const p of proofs) {
              if (!p.arn) continue
              taskRoleEdges.push({
                clusterName: name,
                roleArn: p.arn,
                proof: `ECS service ${svc.serviceName} task definition ${tdName} ${p.which}`,
              })
            }
          } catch {
            /* task def missing */
          }
        }),
      )
      return described
    }),
  )
  const services = perCluster.flat()

  const neededArns = new Set(taskRoleEdges.map((e) => e.roleArn))
  const workload = roles.filter((r) => {
    const n = r.RoleName ?? ''
    return neededArns.has(r.Arn ?? '') || isWorkloadRoleName(n)
  })

  const roleAllows = (
    await Promise.all(
      workload.map((role) => loadRoleAllows(role, limit, signal)),
    )
  ).filter((a): a is RoleAllows => a !== null)

  return { services, roleAllows, taskRoleEdges }
}

async function collectAttributes(
  arns: readonly string[],
  read: (arn: string) => Promise<Record<string, string> | undefined>,
  limit: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {}
  await Promise.all(
    arns.map((arn) =>
      limit(async () => {
        const attrs = await read(arn)
        if (attrs) out[arn] = attrs
      }),
    ),
  )
  return out
}

let topologyCache: { at: number; value: AccountTopology } | null = null
const topologyFlight = singleFlight<AccountTopology>((value) => {
  topologyCache = { at: Date.now(), value }
})
const TOPOLOGY_CACHE_MS = 5000

/**
 * Prefer console host snapshot (#913). Browser-only — SSR must not recurse
 * into /_awsl/topology while assembling it. null = endpoint unavailable
 * (preview / 404, dev server unreachable, non-timeout 5xx, bad body) → fan-out.
 * Throws TopologyUnreachableError when the server already hit its deadline,
 * and the abort reason once `signal` aborts (deadline / Query cancel).
 */
async function fetchTopologySnapshot(
  signal: AbortSignal,
): Promise<AccountTopology | null> {
  const t0 = performance.now()
  const unavailable = (): null => {
    if (signal.aborted) throw emuAbortReason(signal)
    return null
  }
  let res: Response
  try {
    res = await fetch('/_awsl/topology', {
      headers: { accept: 'application/json' },
      signal,
    })
  } catch {
    return unavailable()
  }
  if (!res.ok) {
    const errBody: unknown = await res.json().catch(() => null)
    const unreachable = unreachableFromSnapshotBody(errBody)
    if (unreachable) throw unreachable
    return unavailable()
  }
  try {
    const body: unknown = await res.json()
    if (!isAccountTopology(body)) return unavailable()
    const roundTrip = Math.round(performance.now() - t0)
    return {
      ...body,
      fetchMs: roundTrip,
      source: 'server-snapshot',
    }
  } catch {
    return unavailable()
  }
}

function warnTopologyBudget(fetchMs: number, source: TopologySource): void {
  const tag = `[architecture-map] topology ${source}`
  if (fetchMs > TOPOLOGY_FETCH_HARD_MS) {
    console.warn(
      `${tag} ${fetchMs}ms exceeds hard budget ${TOPOLOGY_FETCH_HARD_MS}ms`,
    )
  } else if (fetchMs > TOPOLOGY_FETCH_BUDGET_MS) {
    console.warn(
      `${tag} ${fetchMs}ms exceeds ideal budget ${TOPOLOGY_FETCH_BUDGET_MS}ms`,
    )
  }
}

const flightJoiners = new WeakMap<
  Promise<AccountTopology>,
  { uncancelled: number }
>()

/**
 * Single-flight + short cache — StrictMode/HMR must not stampede /aws-iam.
 * `signal` (TanStack Query cancel) detaches this caller with a cancel error and
 * only abandons the underlying run once every joiner has cancelled (a
 * signal-less joiner never gets the abort rejection).
 */
export function fetchAccountTopology(opts?: {
  force?: boolean
  signal?: AbortSignal
}): Promise<AccountTopology> {
  const caller = opts?.signal
  if (caller?.aborted) {
    return Promise.reject(topologyCancelError())
  }
  const force = opts?.force === true
  if (
    !force &&
    topologyCache &&
    Date.now() - topologyCache.at < TOPOLOGY_CACHE_MS
  ) {
    return Promise.resolve(topologyCache.value)
  }
  const run = topologyFlight.run((signal) =>
    fetchAccountTopologyUncached(signal),
  )
  let state = flightJoiners.get(run)
  if (!state) {
    state = { uncancelled: 0 }
    flightJoiners.set(run, state)
  }
  state.uncancelled += 1
  if (!caller) return run

  return new Promise<AccountTopology>((resolve, reject) => {
    let settled = false
    let cancelled = false
    const onCancel = () => {
      if (settled || cancelled) return
      cancelled = true
      const reason = topologyCancelError()
      state.uncancelled -= 1
      const abandoned =
        state.uncancelled === 0 && topologyFlight.abandon(run, reason)
      if (!abandoned) {
        settled = true
        reject(reason)
      }
    }
    caller.addEventListener('abort', onCancel, { once: true })
    run.then(
      (value) => {
        if (settled) return
        settled = true
        caller.removeEventListener('abort', onCancel)
        if (cancelled) reject(topologyCancelError())
        else resolve(value)
      },
      (err: unknown) => {
        if (settled) return
        settled = true
        caller.removeEventListener('abort', onCancel)
        reject(cancelled ? topologyCancelError() : err)
      },
    )
  })
}

/** Server deadline hook (#977): aborts the hung run and frees the single-flight slot. */
export function abandonTopologyInflight(
  target?: Promise<unknown>,
  reason?: unknown,
): boolean {
  return topologyFlight.abandon(target, reason)
}

function tgHealthGap(names: string[]): TopologyGap {
  return {
    id: 'gap-tg-health',
    label: `Target health unavailable for ${names.length} target group(s)`,
    detail: `TG→instance edges omitted (DescribeTargetHealth timed out or failed): ${names.sort().join(', ')}`,
  }
}

/** Network LBs / TGs whose attributes the map needs (cross-zone, preserve_client_ip) but could not read. */
export function elbAttributeMisses(
  loadBalancers: readonly LoadBalancer[],
  targetGroups: readonly TargetGroup[],
  lbAttributes: Record<string, Record<string, string>>,
  tgAttributes: Record<string, Record<string, string>>,
): string[] {
  const out: string[] = []
  for (const lb of loadBalancers) {
    const arn = lb.LoadBalancerArn
    if (!arn || lb.Type === 'application' || lbAttributes[arn]) continue
    out.push(lb.LoadBalancerName ?? arn)
  }
  for (const tg of targetGroups) {
    const arn = tg.TargetGroupArn
    if (!arn || tgAttributes[arn]) continue
    if (tg.Protocol === 'HTTP' || tg.Protocol === 'HTTPS') continue
    out.push(tg.TargetGroupName ?? arn)
  }
  return out
}

function elbAttributeGap(names: string[]): TopologyGap {
  return {
    id: 'gap-elb-attributes',
    label: `Load balancer attributes unavailable for ${names.length} resource(s)`,
    detail: `Cross-zone / client-IP-preservation checks skipped (attribute read timed out or failed): ${[...names].sort().join(', ')}`,
  }
}

function naclGap(): TopologyGap {
  return {
    id: 'gap-network-acls',
    label: 'Network ACLs unavailable',
    detail:
      'DescribeNetworkAcls failed — NACL ephemeral-port checks skipped and Trace Path reports NACL not evaluated',
  }
}

/** Undefined when the read fails, so the map reports a gap instead of guessing. */
export async function readNetworkAcls(
  fetcher: () => Promise<NetworkAcl[]>,
): Promise<NetworkAcl[] | undefined> {
  try {
    return await fetcher()
  } catch {
    return undefined
  }
}

export function networkAclGaps(
  networkAcls: readonly NetworkAcl[] | undefined,
): TopologyGap[] {
  return networkAcls ? [] : [naclGap()]
}

function vpcEndpointGap(): TopologyGap {
  return {
    id: 'gap-vpc-endpoints',
    label: 'VPC endpoints unavailable',
    detail:
      'DescribeVpcEndpoints failed — endpoint private DNS / SG / route-table / policy checks skipped and Trace Path reports endpoints not evaluated',
  }
}

export function browserTopologyDeadlineMs(): number {
  return parseTopologyDeadlineMs(
    import.meta.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS,
  )
}

async function fetchAccountTopologyUncached(
  signal: AbortSignal,
): Promise<AccountTopology> {
  // SSR is already bounded by the snapshot plugin's deadline.
  if (typeof window === 'undefined') return fetchAccountTopologyFanOut(signal)
  return fetchBrowserTopologyWithDeadline(signal, browserTopologyDeadlineMs())
}

async function fetchBrowserTopology(
  signal: AbortSignal,
): Promise<AccountTopology> {
  const fromSnapshot = await fetchTopologySnapshot(signal)
  if (fromSnapshot) {
    warnTopologyBudget(fromSnapshot.fetchMs, 'server-snapshot')
    return fromSnapshot
  }
  return fetchAccountTopologyFanOut(signal)
}

/**
 * Browser load (snapshot fetch, then /aws-iam fallback) under one deadline:
 * abort the snapshot request / fan-out (in-flight SDK calls + queued emuLimit
 * slots) when it passes so the single-flight slot frees and the next refetch
 * starts fresh.
 */
async function fetchBrowserTopologyWithDeadline(
  parent: AbortSignal,
  ms: number,
): Promise<AccountTopology> {
  const controller = new AbortController()
  const onParentAbort = () => controller.abort(emuAbortReason(parent))
  if (parent.aborted) onParentAbort()
  else parent.addEventListener('abort', onParentAbort, { once: true })
  let timedOut = false
  try {
    return await withTopologyDeadline(
      fetchBrowserTopology(controller.signal),
      ms,
      () => {
        timedOut = true
        controller.abort(new TopologyUnreachableError(ms))
      },
    )
  } catch (err) {
    if (timedOut) throw new TopologyUnreachableError(ms)
    if (parent.aborted) throw emuAbortReason(parent)
    throw err
  } finally {
    parent.removeEventListener('abort', onParentAbort)
  }
}

async function fetchAccountTopologyFanOut(
  signal: AbortSignal,
): Promise<AccountTopology> {
  const limit = <T>(fn: () => Promise<T>): Promise<T> => emuLimit(fn, signal)
  const checkAborted = (): void => {
    if (signal?.aborted) throw emuAbortReason(signal)
  }

  const t0 =
    typeof performance !== 'undefined' ? performance.now() : Date.now()

  const [
    vpcs,
    subnets,
    igws,
    nats,
    routeTables,
    loadBalancers,
    targetGroups,
    clusterArns,
    databases,
    queueRows,
    bucketList,
    allRoles,
    iamUsers,
    lambdas,
    instances,
    hostedZones,
    autoScalingGroups,
    securityGroups,
    networkAcls,
    vpcEndpoints,
  ] = await Promise.all([
    limit(() => listVpcs(signal)),
    limit(() => listSubnets(undefined, signal)),
    limit(() => listInternetGateways(undefined, signal)),
    limit(() => listNatGateways(undefined, signal)),
    limit(() => listRouteTables(undefined, signal)),
    limit(() => listLoadBalancers(signal)),
    limit(() => listTargetGroups(undefined, signal)),
    limit(() => listClusterArns(signal)),
    limit(() => listDbInstances(signal)),
    limit(() => listQueueRefs(signal)),
    limit(() => listBuckets(signal)),
    limit(() => listWorkloadRoles(signal)),
    limit(() => listIamUsersCapped(signal)),
    limit(() => listLambdasCapped(signal)),
    limit(() => listInstances(signal)),
    limit(() => listHostedZones(signal)),
    limit(() => listAutoScalingGroups(signal)),
    limit(() => listSecurityGroups(signal)),
    limit(() => readNetworkAcls(() => listNetworkAcls(signal))),
    limit(() => listVpcEndpoints(signal).catch(() => undefined)),
  ])
  checkAborted()

  const queues: SqsQueue[] = queueRows.map((q) => ({
    url: q.url,
    name: q.name,
  }))

  const policyFactsRead = collectPolicyFacts({
    vpcs,
    buckets: bucketList
      .map((b) => b.Name)
      .filter((n): n is string => Boolean(n)),
    queues,
    limit,
    signal,
  })

  const clusters = await limit(() => describeClusters(clusterArns, signal))

  const lbArns = loadBalancers
    .map((lb) => lb.LoadBalancerArn)
    .filter((arn): arn is string => Boolean(arn))
  const tgArns = targetGroups
    .map((tg) => tg.TargetGroupArn)
    .filter((arn): arn is string => Boolean(arn))

  const [
    { services, roleAllows, taskRoleEdges },
    zoneRecords,
    health,
    lbTags,
    lbAttributes,
    tgAttributes,
  ] = await Promise.all([
      enrichServicesAndRoles(clusters, allRoles, limit, signal),
      Promise.all(
        hostedZones.map(async (zone) => {
          const rawId = zone.Id ?? ''
          const zoneId = rawId.replace(/^\/hostedzone\//, '')
          if (!zoneId) return null
          try {
            const records = await limit(() =>
              listResourceRecordSets(zoneId, signal),
            )
            return { zoneId, records }
          } catch {
            return null
          }
        }),
      ).then((rows) =>
        rows.filter(
          (r): r is { zoneId: string; records: ResourceRecordSet[] } =>
            r !== null,
        ),
      ),
      collectTargetHealth(tgArns, describeTargetHealthForMap),
      limit(() => describeTagsForMap(lbArns, signal)),
      collectAttributes(
        lbArns,
        (arn) => describeLoadBalancerAttributesForMap(arn, signal),
        limit,
      ),
      collectAttributes(
        tgArns,
        (arn) => describeTargetGroupAttributesForMap(arn, signal),
        limit,
      ),
    ])
  checkAborted()
  const { tgTargets, tgTargetStates, misses: tgHealthMisses } = health
  const attrMisses = elbAttributeMisses(
    loadBalancers,
    targetGroups,
    lbAttributes,
    tgAttributes,
  )

  const roleByArn = new Map<string, Role>()
  for (const r of allRoles) {
    if (r.Arn) roleByArn.set(r.Arn, r)
  }
  const roles: Role[] = []
  const seenRole = new Set<string>()
  for (const r of allRoles) {
    const n = r.RoleName ?? ''
    if (isWorkloadRoleName(n) && r.RoleName && !seenRole.has(r.RoleName)) {
      seenRole.add(r.RoleName)
      roles.push(r)
    }
  }
  for (const edge of taskRoleEdges) {
    const r = roleByArn.get(edge.roleArn)
    if (r?.RoleName && !seenRole.has(r.RoleName)) {
      seenRole.add(r.RoleName)
      roles.push(r)
    }
  }
  for (const fn of lambdas) {
    const roleArn = fn.Role
    if (!roleArn) continue
    const r = roleByArn.get(roleArn)
    if (r?.RoleName && !seenRole.has(r.RoleName)) {
      seenRole.add(r.RoleName)
      roles.push(r)
    }
  }

  const buckets = bucketList
    .map((b) => b.Name)
    .filter((n): n is string => Boolean(n))

  const base = {
    vpcs,
    subnets,
    igws,
    nats,
    routeTables,
    ...(networkAcls ? { networkAcls } : {}),
    ...(vpcEndpoints ? { vpcEndpoints } : {}),
    loadBalancers,
    targetGroups,
    clusters,
    services,
    databases,
    queues,
    buckets,
    roles,
    iamUsers,
    lambdas,
    instances,
    hostedZones,
    zoneRecords,
    autoScalingGroups,
    tgTargets,
    tgTargetStates,
    securityGroups,
    lbTags,
    lbAttributes,
    tgAttributes,
  }

  const { facts: policyFacts, gaps: policyGaps } = await policyFactsRead
  checkAborted()
  const withPolicy = await applyPolicyFacts(
    buildNodes(base),
    policyFacts,
    { region: config.region, account: config.accountId },
    simulateDecider(signal),
    limit,
  )
  checkAborted()
  const nodes = withPolicy.nodes
  const { edges, gaps } = buildEdges(base, nodes, roleAllows)

  const seen = new Set(edges.map((e) => e.id))
  const roleNodeByArn = new Map<string, string>()
  for (const n of nodes) {
    if (n.kind === 'iam-role' && n.arn) roleNodeByArn.set(n.arn, n.id)
  }
  for (const tr of taskRoleEdges) {
    const roleId = roleNodeByArn.get(tr.roleArn)
    const ecsId = `ecs:${tr.clusterName}`
    if (roleId && nodes.some((n) => n.id === ecsId)) {
      pushEdge(edges, seen, ecsId, roleId, 'identity', tr.proof)
    }
  }

  for (const fn of lambdas) {
    const name = fn.FunctionName
    const roleArn = fn.Role
    if (!name || !roleArn) continue
    const roleId = roleNodeByArn.get(roleArn)
    const lambdaId = `lambda:${name}`
    if (roleId && nodes.some((n) => n.id === lambdaId)) {
      pushEdge(
        edges,
        seen,
        lambdaId,
        roleId,
        'identity',
        `Lambda ${name} execution role`,
      )
    }
  }

  const t1 =
    typeof performance !== 'undefined' ? performance.now() : Date.now()
  const fetchMs = Math.round(t1 - t0)
  warnTopologyBudget(fetchMs, 'client-fanout')

  return {
    ...base,
    fetchedAt: new Date().toISOString(),
    fetchMs,
    source: 'client-fanout',
    nodes,
    edges,
    gaps: [
      ...gaps,
      ...(tgHealthMisses.length ? [tgHealthGap(tgHealthMisses)] : []),
      ...(attrMisses.length ? [elbAttributeGap(attrMisses)] : []),
      ...networkAclGaps(networkAcls),
      ...(vpcEndpoints ? [] : [vpcEndpointGap()]),
      ...policyGaps,
      ...(withPolicy.evalFailures > 0
        ? [policyEvalGap(withPolicy.evalFailures)]
        : []),
    ],
  }
}
