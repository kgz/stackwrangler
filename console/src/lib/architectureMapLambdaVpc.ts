/**
 * Lambda-in-VPC reachability for the architecture map (#927):
 *
 * - a function attached to a VPC loses the default Internet: its ENIs never get
 *   public IPs, so only a NAT route (not an IGW route) reaches the Internet,
 *   and AWS APIs need a NAT or a VPC endpoint,
 * - a subnet with too few IPs for the Lambda ENIs placed in it.
 *
 * Pure: ListFunctions `VpcConfig` + the subnet / route-table / endpoint facts
 * on the map nodes in, verdicts and alerts out. LocalEmu stores the VpcConfig
 * and endpoints but enforces neither (see docs/architecture-map-org.md).
 */
import type {
  RouteTable,
  SecurityGroup,
  Subnet,
  VpcEndpoint,
} from '@aws-sdk/client-ec2'
import type { FunctionConfiguration } from '@aws-sdk/client-lambda'
import {
  classifyDefaultRoute,
  sgAdmits,
  sgIngressRules,
  type DefaultRouteKind,
} from './architectureMapReach'
import type {
  ArchAlertSeverity,
  ArchEdge,
  ArchLambdaVpc,
  ArchNode,
  ArchNodeAlert,
  ArchNodeKind,
  ArchReach,
  ArchVpcEndpoint,
} from './topology'

// --- Endpoint / route-table graph (mirrors #926) -----------------------------
// `endpointType`, `serviceOf`, `subnetRouteTableId` and `vpcEndpointReach` are
// the same logic as architectureMapVpcEndpoints.ts from #926 (same names and
// signatures, kept verbatim). Once #926 is on the branch, delete this block and
// `import { subnetRouteTableId, vpcEndpointReach } from
// './architectureMapVpcEndpoints'` here and in topology.ts — do not diverge.

function serviceOf(name: string): { service: string; aws: boolean } {
  const parts = name.split('.')
  if (parts[0] === 'com' && parts[1] === 'amazonaws' && parts.length >= 4) {
    return { service: parts.slice(3).join('.'), aws: true }
  }
  return { service: name, aws: false }
}

function endpointType(
  raw: string | undefined,
): ArchVpcEndpoint['type'] | 'other' {
  const t = (raw ?? '').toLowerCase()
  if (t === 'interface') return 'interface'
  if (t === 'gateway') return 'gateway'
  return 'other'
}

/** Subnet's route table: explicit association, else the VPC main table. */
export function subnetRouteTableId(
  subnetId: string,
  vpcId: string | undefined,
  routeTables: readonly RouteTable[],
): string | null {
  const explicit = routeTables.find((r) =>
    (r.Associations ?? []).some((a) => a.SubnetId === subnetId),
  )
  if (explicit?.RouteTableId) return explicit.RouteTableId
  if (!vpcId) return null
  const main = routeTables.find(
    (r) =>
      r.VpcId === vpcId && (r.Associations ?? []).some((a) => a.Main === true),
  )
  return main?.RouteTableId ?? null
}

/**
 * Endpoint + route table facts for one VPC node. Empty when DescribeVpcEndpoints
 * was not read (detectors then skip instead of guessing).
 */
export function vpcEndpointReach(
  vpcId: string,
  endpoints: readonly VpcEndpoint[] | undefined,
  routeTables: readonly RouteTable[],
  subnets: readonly Subnet[],
  groups: readonly SecurityGroup[],
): ArchReach {
  if (!endpoints) return {}
  const mine: ArchVpcEndpoint[] = []
  for (const ep of endpoints) {
    if (ep.VpcId !== vpcId || !ep.VpcEndpointId || !ep.ServiceName) continue
    if (ep.State && ep.State.toLowerCase() !== 'available') continue
    const type = endpointType(ep.VpcEndpointType)
    if (type === 'other') continue
    const { service, aws } = serviceOf(ep.ServiceName)
    const sgIds = (ep.Groups ?? [])
      .map((g) => g.GroupId)
      .filter((g): g is string => Boolean(g))
    const rules = sgIds.length > 0 ? sgIngressRules(sgIds, groups) : null
    const viaRoutes = routeTables
      .filter((r) =>
        (r.Routes ?? []).some((route) => route.GatewayId === ep.VpcEndpointId),
      )
      .map((r) => r.RouteTableId)
      .filter((id): id is string => Boolean(id))
    mine.push({
      id: ep.VpcEndpointId,
      type,
      service,
      awsService: aws,
      privateDns:
        type === 'interface' && typeof ep.PrivateDnsEnabled === 'boolean'
          ? ep.PrivateDnsEnabled
          : null,
      subnetIds: [...(ep.SubnetIds ?? [])],
      securityGroupIds: sgIds,
      ...(rules ? { sgIngress: rules } : {}),
      routeTableIds: [...new Set([...(ep.RouteTableIds ?? []), ...viaRoutes])],
    })
  }
  const rtbBySubnet: Record<string, string> = {}
  for (const s of subnets) {
    if (s.VpcId !== vpcId || !s.SubnetId) continue
    const rtb = subnetRouteTableId(s.SubnetId, vpcId, routeTables)
    if (rtb) rtbBySubnet[s.SubnetId] = rtb
  }
  return { vpcEndpoints: mine, rtbBySubnet }
}

// --- Lambda VPC ingest -------------------------------------------------------

/** VPC attachment of a function; null when it is not attached to subnets. */
export function lambdaVpcReach(fn: FunctionConfiguration): ArchLambdaVpc | null {
  const subnetIds = (fn.VpcConfig?.SubnetIds ?? []).filter(Boolean)
  if (subnetIds.length === 0) return null
  const vpcId = fn.VpcConfig?.VpcId
  return {
    ...(vpcId ? { vpcId } : {}),
    subnetIds,
    securityGroupIds: (fn.VpcConfig?.SecurityGroupIds ?? []).filter(Boolean),
  }
}

// --- Verdicts ----------------------------------------------------------------

export const LAMBDA_VPC_NO_PATH_REASON =
  'BLOCKED: Lambda in VPC · no NAT route and no VPC endpoint for the service'

/** IPs AWS reserves in every subnet (network, router, DNS, future use, broadcast). */
const AWS_RESERVED_IPS = 5
/** /28 and smaller: at most 11 usable IPs. */
const SMALL_SUBNET_USABLE_IPS = 11
const ENDPOINT_PORT = 443

/** Services the map can name from a role's Allow targets that need an API path. */
const API_SERVICE_BY_KIND: Partial<Record<ArchNodeKind, string>> = {
  s3: 's3',
  sqs: 'sqs',
}

export function lambdaServiceForNode(node: ArchNode | undefined): string | null {
  return (node && API_SERVICE_BY_KIND[node.kind]) ?? null
}

export type LambdaVpcRiskKind = 'no-egress' | 'subnet-small' | 'subnet-exhausted'

export type LambdaVpcRisk = {
  kind: LambdaVpcRiskKind
  /** Lambda (no-egress) or subnet (capacity) carrying the finding. */
  nodeId: string
  /** First offending subnet (no-egress) or first Lambda in the subnet. */
  relatedId: string
  severity: ArchAlertSeverity
  blockReason: string
  detail: string
  remediation: string
}

function metaValue(node: ArchNode, label: string): string | null {
  return node.meta.find((m) => m.label === label)?.value ?? null
}

function subnetIdOf(subnet: ArchNode): string {
  return subnet.id.startsWith('subnet:') ? subnet.id.slice(7) : subnet.id
}

function egressOf(subnet: ArchNode): DefaultRouteKind {
  return classifyDefaultRoute(metaValue(subnet, 'Default route') ?? 'unknown')
}

function egressText(kind: DefaultRouteKind): string {
  if (kind === 'igw') return 'default route is an Internet gateway'
  if (kind === 'none') return 'no default route'
  return 'default route is a NAT gateway'
}

/** Usable IPv4 addresses from the CIDR (AWS keeps 5); null when not parseable. */
export function subnetUsableIps(cidr: string | null): number | null {
  const prefix = Number(cidr?.split('/')[1])
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null
  return Math.max(0, 2 ** (32 - prefix) - AWS_RESERVED_IPS)
}

function freeIps(subnet: ArchNode): number | null {
  const raw = metaValue(subnet, 'Free IPs')
  if (raw === null || raw === '—') return null
  const n = Number(raw)
  return Number.isInteger(n) ? n : null
}

type ServiceVerdict =
  | { status: 'ok'; via: string }
  | { status: 'blocked'; why: string }
  | { status: 'unknown' }

/** Can a Lambda ENI in a NAT-less subnet reach the service through an endpoint? */
function endpointVerdict(
  service: string,
  subnet: ArchNode,
  vpc: ArchNode,
  groupIds: readonly string[],
): ServiceVerdict {
  const rtb = vpc.reach?.rtbBySubnet?.[subnetIdOf(subnet)]
  const why: string[] = []
  let undecidable = false
  const mine = (vpc.reach?.vpcEndpoints ?? []).filter(
    (e) => e.service === service && e.awsService,
  )
  for (const ep of mine) {
    if (ep.type === 'gateway') {
      if (!rtb) {
        undecidable = true
      } else if (ep.routeTableIds.includes(rtb)) {
        return { status: 'ok', via: `gateway endpoint ${ep.id} on route table ${rtb}` }
      } else {
        why.push(`gateway endpoint ${ep.id} is not on route table ${rtb}`)
      }
      continue
    }
    if (ep.privateDns === false) {
      why.push(`interface endpoint ${ep.id} has private DNS off`)
      continue
    }
    if (
      ep.sgIngress &&
      sgAdmits(ep.sgIngress, { groupIds, cidrs: null }, 'tcp', ENDPOINT_PORT) ===
        'no'
    ) {
      why.push(
        `interface endpoint ${ep.id} security group has no inbound TCP/443 from the function's security group`,
      )
      continue
    }
    return { status: 'ok', via: `interface endpoint ${ep.id}` }
  }
  if (undecidable) return { status: 'unknown' }
  return {
    status: 'blocked',
    why: why.length > 0 ? why.join('; ') : `no ${service} endpoint in the VPC`,
  }
}

type LambdaPlace = {
  lambda: ArchNode
  vpc: ArchNode
  subnets: ArchNode[]
  groupIds: string[]
}

function placeOf(
  nodes: readonly ArchNode[],
  lambda: ArchNode,
): LambdaPlace | null {
  const cfg = lambda.reach?.lambdaVpc
  if (!cfg) return null
  const subnets = cfg.subnetIds
    .map((id) => nodes.find((n) => n.id === `subnet:${id}`))
    .filter((n): n is ArchNode => n !== undefined)
  if (subnets.length === 0) return null
  const vpcId = cfg.vpcId ?? subnets[0]?.vpcId
  const vpc = vpcId ? nodes.find((n) => n.id === `vpc:${vpcId}`) : undefined
  if (!vpc?.reach?.vpcEndpoints) return null
  return { lambda, vpc, subnets, groupIds: cfg.securityGroupIds }
}

export type LambdaServiceCheck =
  | { status: 'blocked'; reason: string; subnet: ArchNode }
  | { status: 'ok'; note: string; subnet: ArchNode }

/**
 * Lambda → AWS service (S3 bucket / SQS queue node). Null when the function is
 * not in a VPC, endpoints were not read, or a subnet's route cannot be judged
 * — never a guess. IAM / endpoint / resource policy is never evaluated.
 */
export function lambdaServiceCheck(
  nodes: readonly ArchNode[],
  lambda: ArchNode,
  service: string,
): LambdaServiceCheck | null {
  const place = placeOf(nodes, lambda)
  if (!place) return null
  const notes: string[] = []
  for (const subnet of place.subnets) {
    const egress = egressOf(subnet)
    if (egress === 'nat') {
      notes.push(`${subnet.label} via NAT`)
      continue
    }
    if (egress === 'other' || egress === 'unknown') return null
    const v = endpointVerdict(service, subnet, place.vpc, place.groupIds)
    if (v.status === 'unknown') return null
    if (v.status === 'blocked') {
      return { status: 'blocked', reason: LAMBDA_VPC_NO_PATH_REASON, subnet }
    }
    notes.push(`${subnet.label} via ${v.via}`)
  }
  return {
    status: 'ok',
    subnet: place.subnets[0] ?? place.vpc,
    note: `${service} · ${notes.join(', ')} · IAM / resource policy not evaluated`,
  }
}

/** Services the function's role is allowed to call, as far as the map knows. */
function usedApiServices(
  lambda: ArchNode,
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): string[] {
  const roleId = edges.find(
    (e) => e.kind === 'identity' && e.from === lambda.id,
  )?.to
  if (!roleId) return []
  const hub = nodes.find((n) => n.kind === 'iam-allows' && n.roleId === roleId)
  const out = new Set<string>()
  for (const t of hub?.allowBreakdown ?? []) {
    if (t.service === 's3' || t.service === 'sqs') out.add(t.service)
  }
  return [...out].sort()
}

function endpointHint(service: string): string {
  return service === 's3'
    ? 'a gateway endpoint com.amazonaws.<region>.s3 associated with the subnet route table'
    : `an interface endpoint com.amazonaws.<region>.${service} with private DNS on`
}

type NoEgressFinding = {
  subnet: ArchNode
  egress: DefaultRouteKind
  missing: string[]
  why: string[]
}

function noEgressRisk(
  place: LambdaPlace,
  used: readonly string[],
): LambdaVpcRisk | null {
  const findings: NoEgressFinding[] = []
  for (const subnet of place.subnets) {
    const egress = egressOf(subnet)
    if (egress !== 'none' && egress !== 'igw') continue
    const missing: string[] = []
    const why: string[] = []
    for (const service of used) {
      const v = endpointVerdict(service, subnet, place.vpc, place.groupIds)
      if (v.status === 'blocked') {
        missing.push(service)
        why.push(v.why)
      }
    }
    if (used.length > 0 ? missing.length > 0 : place.vpc.reach?.vpcEndpoints?.length === 0) {
      findings.push({ subnet, egress, missing, why })
    }
  }
  const first = findings[0]
  if (!first) return null
  const knownUse = used.length > 0
  const igw = findings.some((f) => f.egress === 'igw')
  const label = place.lambda.label
  const where = findings
    .map((f) => `${f.subnet.label} (${egressText(f.egress)})`)
    .join(', ')
  const missingAll = [...new Set(findings.flatMap((f) => f.missing))].sort()
  const noInternet = igw
    ? 'An Internet gateway route does not help because Lambda ENIs never get public IPs.'
    : 'With no NAT gateway route the subnet has no Internet.'
  const detail = knownUse
    ? `Lambda ${label} is attached to ${where} and its role allows ${missingAll.join(' / ')}, but the VPC has no path to ${missingAll.length > 1 ? 'them' : 'it'}: ${[...new Set(findings.flatMap((f) => f.why))].join('; ')}. ${noInternet} Those calls hang until the function times out. Which services it calls is inferred from the role's S3 / SQS Allow statements only.`
    : `Lambda ${label} is attached to ${where} and the VPC has no VPC endpoints: it has no path to the Internet or to AWS APIs (SQS, Secrets Manager, ECR, STS, …). ${noInternet} That is fine if it only talks to resources inside the VPC such as RDS; any other call hangs until the function times out.`
  const fix = knownUse
    ? `Add ${missingAll.map(endpointHint).join(' and ')}, or route 0.0.0.0/0 to a NAT gateway in a public subnet. Interface endpoints need an inbound TCP/443 rule from the function's security group. Apply it to every subnet in the function's VpcConfig — Lambda uses any of them.`
    : `If the function calls AWS APIs, route 0.0.0.0/0 to a NAT gateway in a public subnet, or add interface endpoints (sqs, secretsmanager, ecr.api, ecr.dkr, sts, …) and a gateway endpoint for s3 / dynamodb. If it only talks to RDS inside the VPC, nothing to do.`
  return {
    kind: 'no-egress',
    nodeId: place.lambda.id,
    relatedId: first.subnet.id,
    severity: knownUse ? 'high' : 'medium',
    blockReason: LAMBDA_VPC_NO_PATH_REASON,
    detail,
    remediation: fix,
  }
}

function capacityRisks(
  subnet: ArchNode,
  users: readonly ArchNode[],
): LambdaVpcRisk[] {
  const first = users[0]
  if (!first) return []
  const cidr = metaValue(subnet, 'CIDR')
  const usable = subnetUsableIps(cidr)
  const free = freeIps(subnet)
  const combos = new Set(
    users.map((u) => [...(u.reach?.lambdaVpc?.securityGroupIds ?? [])].sort().join(',')),
  ).size
  const ownLine = `${users.length} Lambda function${users.length === 1 ? '' : 's'} (${combos} distinct subnet + security-group combination${combos === 1 ? '' : 's'}) use subnet ${subnet.label}${cidr ? ` (${cidr})` : ''}`
  const model =
    'Lambda attaches through shared ENIs per subnet + security-group combination, not per concurrent execution, so ENI count does not grow with concurrency — the limit you hit is free IPs in the subnet when a scale-out or new version needs another ENI. This is a heuristic: concurrency and live ENI counts are not read.'
  const fix =
    'Give the function private subnets of /24 or larger (one per AZ), keep them dedicated to Lambda, and list at least two AZs in its VpcConfig. Fewer distinct security-group sets also means fewer ENIs.'
  if (free !== null && free <= combos) {
    return [
      {
        kind: 'subnet-exhausted',
        nodeId: subnet.id,
        relatedId: first.id,
        severity: 'high',
        blockReason: 'Lambda subnet out of IPs',
        detail: `${ownLine}, but only ${free} IP${free === 1 ? ' is' : 's are'} free — not enough to add an ENI per combination. ${model}`,
        remediation: fix,
      },
    ]
  }
  if (usable !== null && usable <= SMALL_SUBNET_USABLE_IPS) {
    return [
      {
        kind: 'subnet-small',
        nodeId: subnet.id,
        relatedId: first.id,
        severity: 'medium',
        blockReason: 'Lambda subnet too small',
        detail: `${ownLine}: ${cidr} has only ${usable} usable IPs after AWS reserves ${AWS_RESERVED_IPS}, so there is almost no headroom for new ENIs. ${model}`,
        remediation: fix,
      },
    ]
  }
  return []
}

/**
 * Passive audit: Lambda in a VPC with no NAT route and no endpoint for the
 * services its role uses, and subnets too small for the Lambda ENIs in them.
 * Functions outside a VPC, unread endpoints / route tables and subnets whose
 * default route is a TGW / peering / ENI (not judged) stay quiet.
 */
export function detectLambdaVpcRisks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): LambdaVpcRisk[] {
  const risks: LambdaVpcRisk[] = []
  const bySubnet = new Map<string, ArchNode[]>()
  for (const lambda of nodes) {
    if (lambda.kind !== 'lambda') continue
    const cfg = lambda.reach?.lambdaVpc
    if (!cfg) continue
    for (const id of new Set(cfg.subnetIds)) {
      bySubnet.set(`subnet:${id}`, [...(bySubnet.get(`subnet:${id}`) ?? []), lambda])
    }
    const place = placeOf(nodes, lambda)
    if (!place) continue
    const risk = noEgressRisk(place, usedApiServices(lambda, nodes, edges))
    if (risk) risks.push(risk)
  }
  for (const [subnetId, users] of bySubnet) {
    const subnet = nodes.find((n) => n.id === subnetId)
    if (subnet) risks.push(...capacityRisks(subnet, users))
  }
  return risks
}

const ALERT_META: Record<
  LambdaVpcRiskKind,
  { title: string; checkId: string }
> = {
  'no-egress': {
    title: 'Lambda in VPC without NAT or endpoint',
    checkId: 'reachability.lambda_vpc_no_egress',
  },
  'subnet-small': {
    title: 'Lambda subnet too small',
    checkId: 'reachability.lambda_vpc_subnet_small',
  },
  'subnet-exhausted': {
    title: 'Lambda subnet out of IPs',
    checkId: 'reachability.lambda_vpc_subnet_exhausted',
  },
}

export function lambdaVpcRiskLabel(kind: LambdaVpcRiskKind): string {
  return ALERT_META[kind].title
}

export function lambdaVpcAlertsFromRisks(
  risks: readonly LambdaVpcRisk[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const r of risks) {
    const meta = ALERT_META[r.kind]
    const base = {
      source: 'reachability' as const,
      severity: r.severity,
      title: meta.title,
      detail: r.detail,
      remediation: r.remediation,
      checkId: meta.checkId,
    }
    out.push({
      ...base,
      id: `reachability:lambda-vpc:${r.kind}:${r.nodeId}`,
      nodeId: r.nodeId,
    })
    out.push({
      ...base,
      id: `reachability:lambda-vpc-rel:${r.kind}:${r.relatedId}:${r.nodeId}`,
      nodeId: r.relatedId,
    })
  }
  return out
}
