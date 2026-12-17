/**
 * VPC endpoint model for the architecture map (#926): "works with NAT, dies
 * without". Three traps, all invisible until the NAT goes away:
 *
 * - interface endpoint with private DNS off (the service hostname still
 *   resolves to the public IP),
 * - endpoint security group without inbound 443 from the caller,
 * - gateway endpoint (S3 / DynamoDB) not associated with the route table of
 *   the caller's subnet.
 *
 * Pure: DescribeVpcEndpoints / DescribeRouteTables shapes in, verdicts and
 * alerts out. Endpoints are read as metadata — see docs/architecture-map-org.md
 * for what LocalEmu stores versus enforces.
 */
import type {
  RouteTable,
  SecurityGroup,
  Subnet,
  VpcEndpoint,
} from '@aws-sdk/client-ec2'
import {
  defaultRouteKind,
  ec2Source,
  sgAdmits,
  sgIngressRules,
  subnetRouteTable,
  type DefaultRouteKind,
  type SgSource,
} from './architectureMapReach'
import type {
  ArchAlertSeverity,
  ArchNode,
  ArchNodeAlert,
  ArchNodeKind,
  ArchReach,
  ArchVpcEndpoint,
} from './topology'

export const VPCE_PRIVATE_DNS_REASON =
  'BLOCKED: VPC endpoint private DNS off · service hostname resolves to the public IP'
export const VPCE_SG_REASON =
  'BLOCKED: VPC endpoint SG denies the caller on TCP/443'
export const VPCE_GATEWAY_RTB_REASON =
  'BLOCKED: gateway endpoint not associated with the subnet route table'
export const VPCE_NO_ENDPOINT_REASON =
  'BLOCKED: no VPC endpoint and no default route to reach the service'

const ENDPOINT_PORT = 443

export const POLICY_NOT_EVALUATED = 'IAM / resource policy not evaluated'

export type VpceRiskKind = 'private-dns-off' | 'endpoint-sg' | 'gateway-rtb'

export type VpceRisk = {
  kind: VpceRiskKind
  endpointId: string
  service: string
  /** Subnet (dns / gateway) or caller (SG) carrying the finding. */
  nodeId: string
  /** First compute in the subnet (dns / gateway) or the caller's subnet (SG). */
  relatedId: string
  /** `high` = the call dies without NAT; `medium` = works only through NAT. */
  severity: ArchAlertSeverity
  blockReason: string
  detail: string
}

const REGION = /^[a-z]{2,}(?:-[a-z]+)+-\d+$/

/**
 * Only `com.amazonaws.<region>.<service>` is an AWS service endpoint. A
 * PrivateLink service (`com.amazonaws.vpce.<region>.vpce-svc-…`) or any other
 * shape keeps its full name and is never judged (private DNS is off by default).
 */
function serviceOf(name: string): { service: string; aws: boolean } {
  const parts = name.split('.')
  if (
    parts[0] === 'com' &&
    parts[1] === 'amazonaws' &&
    parts.length >= 4 &&
    REGION.test(parts[2] ?? '')
  ) {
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
      ...(ep.PolicyDocument ? { policyDocument: ep.PolicyDocument } : {}),
    })
  }
  const rtbBySubnet: Record<string, string> = {}
  for (const s of subnets) {
    if (s.VpcId !== vpcId || !s.SubnetId) continue
    const rtb = subnetRouteTable(s.SubnetId, vpcId, routeTables)?.RouteTableId
    if (rtb) rtbBySubnet[s.SubnetId] = rtb
  }
  return { vpcEndpoints: mine, rtbBySubnet }
}

/** EC2 caller facts; null when neither its SGs nor its address were read. */
function callerOf(node: ArchNode): SgSource | null {
  const reach = node.reach
  return reach?.securityGroupIds || reach?.privateIp ? ec2Source(node) : null
}

export type VpceContext = {
  vpc: ArchNode
  subnet: ArchNode
  /** Compute node in the subnet (the caller), when picking a path. */
  caller?: ArchNode
}

type Finding = Omit<VpceRisk, 'nodeId' | 'relatedId'>

function subnetIdOf(subnet: ArchNode): string {
  return subnet.id.startsWith('subnet:') ? subnet.id.slice(7) : subnet.id
}

function missingEndpointDetail(
  ep: ArchVpcEndpoint,
  subnet: ArchNode,
  rtb: string,
  egress: DefaultRouteKind,
): string {
  return egress === 'none'
    ? `Gateway endpoint ${ep.id} (${ep.service}) is not associated with route table ${rtb} of subnet ${subnet.label}, and that subnet has no default route — ${ep.service} calls from it have no path (they only worked while a NAT was routed).`
    : `Gateway endpoint ${ep.id} (${ep.service}) is not associated with route table ${rtb} of subnet ${subnet.label} — ${ep.service} calls leave through the NAT (data-processing charges, no endpoint policy) and die when it goes.`
}

/** One endpoint's verdict for one subnet (+ caller). Null = fine or not decidable. */
function endpointFinding(
  ep: ArchVpcEndpoint,
  ctx: VpceContext,
): Finding | null {
  if (!ep.awsService) return null
  const { subnet } = ctx
  const egress = defaultRouteKind(subnet)
  const dies = egress === 'none'
  // Public / peered egress does not depend on the endpoint; unknown routes cannot be judged.
  const needsEndpoint = dies || egress === 'nat'

  if (ep.type === 'gateway') {
    const rtb = ctx.vpc.reach?.rtbBySubnet?.[subnetIdOf(subnet)]
    if (!rtb || !needsEndpoint || ep.routeTableIds.includes(rtb)) return null
    return {
      kind: 'gateway-rtb',
      endpointId: ep.id,
      service: ep.service,
      severity: dies ? 'high' : 'medium',
      blockReason: VPCE_GATEWAY_RTB_REASON,
      detail: missingEndpointDetail(ep, subnet, rtb, egress),
    }
  }

  if (ep.privateDns === false) {
    if (!needsEndpoint) return null
    return {
      kind: 'private-dns-off',
      endpointId: ep.id,
      service: ep.service,
      severity: dies ? 'high' : 'medium',
      blockReason: VPCE_PRIVATE_DNS_REASON,
      detail: dies
        ? `Interface endpoint ${ep.id} (${ep.service}) has private DNS off: the regional ${ep.service} hostname still resolves to the public IP and subnet ${subnet.label} has no default route — calls using the default hostname time out.`
        : `Interface endpoint ${ep.id} (${ep.service}) has private DNS off: the regional ${ep.service} hostname still resolves to the public IP, so subnet ${subnet.label} reaches ${ep.service} through the NAT, not the endpoint, and dies when the NAT goes. Callers using the endpoint-specific DNS name are unaffected.`,
    }
  }

  if (ep.privateDns === true && ep.sgIngress && ctx.caller) {
    const src = callerOf(ctx.caller)
    if (!src) return null
    if (sgAdmits(ep.sgIngress, src, 'tcp', ENDPOINT_PORT) !== 'no') return null
    return {
      kind: 'endpoint-sg',
      endpointId: ep.id,
      service: ep.service,
      severity: 'high',
      blockReason: VPCE_SG_REASON,
      detail: `Interface endpoint ${ep.id} (${ep.service}) resolves privately, but its security group (${ep.securityGroupIds.join(', ')}) has no inbound TCP/443 from ${ctx.caller.label}'s security group or address — the call times out even with a NAT.`,
    }
  }
  return null
}

function endpointOk(ep: ArchVpcEndpoint, ctx: VpceContext): string | null {
  if (ep.type === 'gateway') {
    const rtb = ctx.vpc.reach?.rtbBySubnet?.[subnetIdOf(ctx.subnet)]
    return rtb && ep.routeTableIds.includes(rtb)
      ? `gateway endpoint ${ep.id} on route table ${rtb}`
      : null
  }
  if (ep.awsService && ep.privateDns === true) {
    const sg =
      ep.sgIngress && ctx.caller && callerOf(ctx.caller)
        ? `endpoint SG allows TCP/${ENDPOINT_PORT}`
        : 'endpoint SG not evaluated'
    return `interface endpoint ${ep.id} with private DNS · ${sg}`
  }
  return null
}

export type VpceServiceCheck =
  | { status: 'blocked'; reason: string }
  | {
      status: 'ok'
      /** The route taken, without the policy caveat. */
      path: string
      note: string
      /** Endpoint carrying the call; null = the public endpoint via the default route. */
      via: string | null
    }

/** Map node kinds to the AWS service short name an endpoint would carry. */
const SERVICE_BY_KIND: Partial<Record<ArchNodeKind, string>> = {
  s3: 's3',
  sqs: 'sqs',
}

export function serviceForNode(node: ArchNode | undefined): string | null {
  return (node && SERVICE_BY_KIND[node.kind]) ?? null
}

type ServiceVerdict = {
  /** First endpoint that carries the call, with its note. */
  serves: { endpointId: string; note: string } | null
  findings: Finding[]
  /** An endpoint that is neither working nor failing on the facts read. */
  undecided: boolean
}

/**
 * Every endpoint for one service judged for one subnet (+ caller). One working
 * endpoint is enough: the call is only at risk when none of them serves it.
 */
function serviceVerdict(
  endpoints: readonly ArchVpcEndpoint[],
  ctx: VpceContext,
): ServiceVerdict {
  const verdict: ServiceVerdict = { serves: null, findings: [], undecided: false }
  for (const ep of endpoints) {
    if (!ep.awsService) continue
    const f = endpointFinding(ep, ctx)
    if (f) {
      verdict.findings.push(f)
      continue
    }
    const note = endpointOk(ep, ctx)
    if (note) verdict.serves ??= { endpointId: ep.id, note }
    else verdict.undecided = true
  }
  return verdict
}

/**
 * Findings to report: none when any endpoint serves. An undecided sibling
 * hides route / DNS findings, but not a private-DNS endpoint's SG finding: that
 * endpoint owns the default hostname, so its verdict stands on its own.
 */
function unservedFindings(v: ServiceVerdict): Finding[] {
  if (v.serves) return []
  return v.undecided
    ? v.findings.filter((f) => f.kind === 'endpoint-sg')
    : v.findings
}

/**
 * Compute → AWS service (S3 bucket / SQS queue node) from the caller's subnet.
 * Null when endpoints were not read, the caller has no subnet / VPC facts, or
 * the egress path is unknown (an SG finding does not need a route) — never a guess.
 */
export function vpceServiceCheck(
  service: string,
  ctx: VpceContext,
): VpceServiceCheck | null {
  const eps = ctx.vpc.reach?.vpcEndpoints
  if (!eps) return null
  const egress = defaultRouteKind(ctx.subnet)

  const verdict = serviceVerdict(
    eps.filter((e) => e.service === service),
    ctx,
  )
  const findings = unservedFindings(verdict)
  const hard = findings.find((f) => f.severity === 'high')
  if (egress === 'unknown') {
    return hard ? { status: 'blocked', reason: hard.blockReason } : null
  }
  if (verdict.serves) {
    return {
      status: 'ok',
      path: `${service} via ${verdict.serves.note}`,
      note: `${service} via ${verdict.serves.note} · ${POLICY_NOT_EVALUATED}`,
      via: verdict.serves.endpointId,
    }
  }
  if (hard) return { status: 'blocked', reason: hard.blockReason }
  const soft = findings[0]
  if (soft) {
    const path = `${service} reaches the public endpoint through the NAT, not the endpoint (${soft.kind === 'gateway-rtb' ? `gateway endpoint ${soft.endpointId} not on this route table` : `interface endpoint ${soft.endpointId} private DNS off`})`
    return {
      status: 'ok',
      path,
      note: `${path} · ${POLICY_NOT_EVALUATED}`,
      via: null,
    }
  }
  if (egress === 'none' && !verdict.undecided) {
    return { status: 'blocked', reason: VPCE_NO_ENDPOINT_REASON }
  }
  const path = `${service} via default route (${egress}), no endpoint used`
  return {
    status: 'ok',
    path,
    note: `${path} · ${POLICY_NOT_EVALUATED}`,
    via: null,
  }
}

/**
 * Passive audit over VPC nodes carrying endpoint facts. `computeIn` lists the
 * compute mapped into a subnet; subnets without compute are not judged.
 * Endpoints are grouped by service per subnet and flagged only when none of
 * them serves the call — the same rule Trace Path applies.
 */
export function detectVpceRisks(
  nodes: readonly ArchNode[],
  subnetsOf: (vpc: ArchNode) => ArchNode[],
  computeIn: (subnet: ArchNode) => ArchNode[],
): VpceRisk[] {
  const risks: VpceRisk[] = []
  const seen = new Set<string>()
  const push = (r: VpceRisk) => {
    const key = `${r.kind}|${r.endpointId}|${r.nodeId}`
    if (seen.has(key)) return
    seen.add(key)
    risks.push(r)
  }
  for (const vpc of nodes) {
    const eps = vpc.kind === 'vpc' ? vpc.reach?.vpcEndpoints : undefined
    if (!eps || eps.length === 0) continue
    const byService = new Map<string, ArchVpcEndpoint[]>()
    for (const ep of eps) {
      if (!ep.awsService) continue
      byService.set(ep.service, [...(byService.get(ep.service) ?? []), ep])
    }
    for (const subnet of subnetsOf(vpc)) {
      const compute = computeIn(subnet)
      const first = compute[0]
      if (!first) continue
      for (const group of byService.values()) {
        for (const caller of compute) {
          for (const f of unservedFindings(
            serviceVerdict(group, { vpc, subnet, caller }),
          )) {
            if (f.kind === 'endpoint-sg') {
              push({ ...f, nodeId: caller.id, relatedId: subnet.id })
            } else {
              push({ ...f, nodeId: subnet.id, relatedId: first.id })
            }
          }
        }
      }
    }
  }
  return risks
}

const ALERT_META: Record<VpceRiskKind, { title: string; checkId: string }> = {
  'private-dns-off': {
    title: 'VPC endpoint private DNS off',
    checkId: 'reachability.vpce_private_dns_off',
  },
  'endpoint-sg': {
    title: 'VPC endpoint SG blocks caller',
    checkId: 'reachability.vpce_endpoint_sg',
  },
  'gateway-rtb': {
    title: 'Gateway endpoint not on route table',
    checkId: 'reachability.vpce_gateway_rtb',
  },
}

export function vpceRiskLabel(kind: VpceRiskKind): string {
  return ALERT_META[kind].title
}

export function vpceAlertsFromRisks(
  risks: readonly VpceRisk[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const r of risks) {
    const meta = ALERT_META[r.kind]
    const base = {
      source: 'reachability' as const,
      severity: r.severity,
      title: meta.title,
      detail: r.detail,
      checkId: meta.checkId,
    }
    out.push({
      ...base,
      id: `reachability:vpce:${r.kind}:${r.endpointId}:${r.nodeId}`,
      nodeId: r.nodeId,
    })
    out.push({
      ...base,
      id: `reachability:vpce-rel:${r.kind}:${r.endpointId}:${r.relatedId}:${r.nodeId}`,
      nodeId: r.relatedId,
    })
  }
  return out
}
