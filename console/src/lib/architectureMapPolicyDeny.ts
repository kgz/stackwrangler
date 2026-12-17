/**
 * VPC DNS flags + resource-policy deny for the architecture map (#929): the
 * last mile after the network path is already open.
 *
 * - `enableDnsSupport` off: no hostname resolves through the VPC resolver;
 *   `enableDnsHostnames` off: interface-endpoint private DNS and RDS names do
 *   not resolve privately. Passive badges + a network-blocked Trace Path hop.
 * - Bucket / queue policy or VPC endpoint policy that Denies the path the call
 *   takes (`aws:SourceVpc` / `aws:SourceVpce`): a policy-blocked hop. The
 *   Allow/Deny judgement is the LocalEmu IAM evaluator reached through
 *   `iam:SimulateCustomPolicy` (the `PolicyDecider` below) — this module does
 *   not evaluate policy documents itself.
 *
 * Pure: Describe* / policy-document shapes in, facts / verdicts / alerts out.
 * SDK reads live in architectureMapPolicyLive.ts.
 */
import type { RouteTable, Subnet, VpcEndpoint } from '@aws-sdk/client-ec2'
import {
  classifyDefaultRoute,
  subnetRouteTable,
  type DefaultRouteKind,
} from './architectureMapReach'
import type {
  ArchAlertSeverity,
  ArchNode,
  ArchNodeAlert,
  ArchNodeKind,
  ArchReach,
} from './topology'

export const DNS_SUPPORT_OFF_REASON =
  'BLOCKED: VPC DNS support off · service hostname does not resolve'
export const NO_SERVICE_PATH_REASON =
  'BLOCKED: no VPC endpoint and no default route to reach the service'
export const BUCKET_POLICY_DENY_PREFIX = 'BLOCKED: bucket policy denies'
export const QUEUE_POLICY_DENY_PREFIX = 'BLOCKED: queue policy denies'
export const ENDPOINT_POLICY_DENY_PREFIX = 'BLOCKED: VPC endpoint policy denies'

/** `network` = no path / name does not resolve; `policy` = path open, a policy says no. */
export type BlockedBy = 'network' | 'policy'

export type PolicyEval = 'allowed' | 'explicitDeny' | 'implicitDeny'

/** One evaluator answer (iam:SimulateCustomPolicy shape, flattened). */
export type ArchPolicyDecision = {
  decision: PolicyEval
  /** Condition keys the matched statements need that the request did not carry. */
  missing: string[]
  /** `Sid` (or evaluator id) of the statements that decided it. */
  sids: string[]
}

/**
 * One VPC endpoint, minimal shape for the policy checks. Mirrors the ingest of
 * #926 (`ArchVpcEndpoint`, architectureMapVpcEndpoints.ts) plus the endpoint
 * policy document; when both land, #926's shape + `policyDocument` replaces
 * this one.
 */
export type ArchPolicyEndpoint = {
  id: string
  type: 'interface' | 'gateway'
  /** Short AWS service name (`s3`, `sqs`, …); the full name for a PrivateLink service. */
  service: string
  /** `com.amazonaws.<region>.<service>` — false for a PrivateLink service. */
  awsService: boolean
  /** Interface endpoints only; null when not reported. */
  privateDns: boolean | null
  subnetIds: string[]
  routeTableIds: string[]
  /** Endpoint policy document (raw JSON); absent = AWS default (full access). */
  policyDocument?: string
}

/** Judgement for one (VPC, path) pair against one bucket / queue. */
export type ArchPolicyVerdict = {
  vpcId: string
  /** Endpoint carrying the call; null = the public endpoint via NAT / IGW. */
  via: string | null
  /** Representative action the policies were judged for. */
  action: string
  /** Bucket / queue policy answer; absent when the resource has none. */
  resource?: ArchPolicyDecision
  /** Endpoint policy answer; absent for the public path or a default policy. */
  endpoint?: ArchPolicyDecision
  /** Why a part could not be judged (policy unread, evaluator unavailable). */
  notEvaluated?: string
}

export type VpcDnsFlags = { support?: boolean; hostnames?: boolean }

export type PolicyQuery = {
  action: string
  resourceArn: string
  /** Identity-style documents (endpoint policy, or an allow-all stand-in). */
  policies: string[]
  resourcePolicy?: string
  context: Record<string, string>
}

/** The LocalEmu evaluator. Null = the call failed (reported, never guessed). */
export type PolicyDecider = (q: PolicyQuery) => Promise<ArchPolicyDecision | null>

export type Limit = <T>(fn: () => Promise<T>) => Promise<T>

const REGION = /^[a-z]{2,}(?:-[a-z]+)+-\d+$/

/**
 * Only `com.amazonaws.<region>.<service>` is an AWS service endpoint. A
 * PrivateLink service (`com.amazonaws.vpce.<region>.vpce-svc-…`) keeps its full
 * name and is never judged.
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

function endpointType(raw: string | undefined): 'interface' | 'gateway' | null {
  const t = (raw ?? '').toLowerCase()
  if (t === 'interface') return 'interface'
  if (t === 'gateway') return 'gateway'
  return null
}

/**
 * DNS flags, endpoints and the subnet → route table map for one VPC node.
 * Absent field = not read, so detectors skip instead of guessing.
 */
export function vpcPolicyReach(
  vpcId: string,
  dns: VpcDnsFlags | undefined,
  endpoints: readonly VpcEndpoint[] | undefined,
  routeTables: readonly RouteTable[],
  subnets: readonly Subnet[],
): ArchReach {
  const out: ArchReach = {}
  if (typeof dns?.support === 'boolean') out.dnsSupport = dns.support
  if (typeof dns?.hostnames === 'boolean') out.dnsHostnames = dns.hostnames
  if (!endpoints) return out
  const mine: ArchPolicyEndpoint[] = []
  for (const ep of endpoints) {
    if (ep.VpcId !== vpcId || !ep.VpcEndpointId || !ep.ServiceName) continue
    if (ep.State && ep.State.toLowerCase() !== 'available') continue
    const type = endpointType(ep.VpcEndpointType)
    if (!type) continue
    const { service, aws } = serviceOf(ep.ServiceName)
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
  out.policyEndpoints = mine
  out.rtbBySubnet = rtbBySubnet
  return out
}

/** Map node kinds to the AWS service short name a policy / endpoint carries. */
const SERVICE_BY_KIND: Partial<Record<ArchNodeKind, string>> = {
  s3: 's3',
  sqs: 'sqs',
}

export function policyServiceFor(node: ArchNode | undefined): string | null {
  return (node && SERVICE_BY_KIND[node.kind]) ?? null
}

/** Representative data-plane call each service is judged for. */
function callOf(
  node: ArchNode,
  region: string,
  account: string,
): { action: string; resourceArn: string } | null {
  if (node.kind === 's3') {
    const name = node.id.startsWith('s3:') ? node.id.slice(3) : node.label
    return { action: 's3:GetObject', resourceArn: `arn:aws:s3:::${name}/*` }
  }
  if (node.kind === 'sqs') {
    const name = node.label
    return {
      action: 'sqs:SendMessage',
      resourceArn: node.arn ?? `arn:aws:sqs:${region}:${account}:${name}`,
    }
  }
  return null
}

const ALLOW_ALL = JSON.stringify({
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }],
})

export const ABSENT_KEY = '(absent)'

/**
 * Request context of a call from `vpcId`. The evaluator treats an absent key
 * as "condition not met" even for negated operators, while AWS treats it as
 * "met" for them (`StringNotEquals aws:SourceVpce` Denies a request that did
 * not come through an endpoint). Keys AWS leaves out of the request are
 * therefore sent as a placeholder no real value equals and no CIDR contains.
 * Keys that cannot be known here (`aws:SourceIp` on the public path,
 * `aws:VpcSourceIp` on the endpoint path) stay absent, so the evaluator
 * reports them missing and the hop says "not decidable".
 */
export function callContext(
  vpcId: string,
  via: string | null,
): Record<string, string> {
  if (via) {
    return {
      'aws:SourceVpc': vpcId,
      'aws:SourceVpce': via,
      'aws:SourceIp': ABSENT_KEY,
    }
  }
  return {
    'aws:SourceVpc': ABSENT_KEY,
    'aws:SourceVpce': ABSENT_KEY,
    'aws:VpcSourceIp': ABSENT_KEY,
  }
}

export type PolicyFacts = {
  vpcDns: Record<string, VpcDnsFlags>
  /** DescribeVpcEndpoints; absent when the read failed. */
  endpoints?: readonly VpcEndpoint[]
  /** Node id → policy document; null = the resource has none; key absent = read failed. */
  resourcePolicies: Record<string, string | null>
}

export type PolicyApplyEnv = {
  routeTables: readonly RouteTable[]
  subnets: readonly Subnet[]
  region: string
  account: string
}

export type PolicyApplyResult = {
  nodes: ArchNode[]
  /** Evaluator calls that failed (0 = every query answered). */
  evalFailures: number
}

const UNREAD_POLICY = 'resource policy could not be read'
const EVAL_FAILED = 'policy evaluator unavailable'

async function verdictFor(
  call: { action: string; resourceArn: string },
  vpcId: string,
  endpoint: ArchPolicyEndpoint | null,
  policy: string | null | undefined,
  decide: PolicyDecider,
  limit: Limit,
  failures: { n: number },
): Promise<ArchPolicyVerdict> {
  const via = endpoint?.id ?? null
  const context = callContext(vpcId, via)
  const verdict: ArchPolicyVerdict = { vpcId, via, action: call.action }
  const notes: string[] = []
  if (policy === undefined) notes.push(UNREAD_POLICY)
  if (typeof policy === 'string') {
    const got = await limit(() =>
      decide({
        action: call.action,
        resourceArn: call.resourceArn,
        policies: [ALLOW_ALL],
        resourcePolicy: policy,
        context,
      }),
    )
    if (got) verdict.resource = got
    else {
      failures.n += 1
      notes.push(EVAL_FAILED)
    }
  }
  if (endpoint?.policyDocument) {
    const got = await limit(() =>
      decide({
        action: call.action,
        resourceArn: call.resourceArn,
        policies: [endpoint.policyDocument ?? ''],
        context,
      }),
    )
    if (got) verdict.endpoint = got
    else {
      failures.n += 1
      notes.push(EVAL_FAILED)
    }
  }
  if (notes.length > 0) verdict.notEvaluated = [...new Set(notes)].join(' · ')
  return verdict
}

/**
 * Stamp DNS flags / endpoints on VPC nodes and, for every S3 bucket / SQS
 * queue, one verdict per (VPC, path): the public endpoint and each AWS-service
 * endpoint of that service in the VPC.
 */
export async function applyPolicyFacts(
  nodes: readonly ArchNode[],
  facts: PolicyFacts,
  env: PolicyApplyEnv,
  decide: PolicyDecider,
  limit: Limit,
): Promise<PolicyApplyResult> {
  const failures = { n: 0 }
  const withVpc = nodes.map((n): ArchNode => {
    if (n.kind !== 'vpc' || !n.vpcId) return n
    const reach = vpcPolicyReach(
      n.vpcId,
      facts.vpcDns[n.vpcId],
      facts.endpoints,
      env.routeTables,
      env.subnets,
    )
    return Object.keys(reach).length > 0
      ? { ...n, reach: { ...n.reach, ...reach } }
      : n
  })
  const vpcs = withVpc.filter((n) => n.kind === 'vpc' && n.vpcId)

  const out = await Promise.all(
    withVpc.map(async (n): Promise<ArchNode> => {
      const service = policyServiceFor(n)
      const call = service ? callOf(n, env.region, env.account) : null
      if (!service || !call) return n
      const policy = facts.resourcePolicies[n.id]
      const jobs: Array<Promise<ArchPolicyVerdict>> = []
      for (const vpc of vpcs) {
        const vpcId = vpc.vpcId
        if (!vpcId) continue
        const eps = (vpc.reach?.policyEndpoints ?? []).filter(
          (e) => e.awsService && e.service === service,
        )
        for (const endpoint of [null, ...eps]) {
          jobs.push(
            verdictFor(call, vpcId, endpoint, policy, decide, limit, failures),
          )
        }
      }
      const policyVerdicts = await Promise.all(jobs)
      return policyVerdicts.length > 0
        ? { ...n, reach: { ...n.reach, policyVerdicts } }
        : n
    }),
  )
  return { nodes: out, evalFailures: failures.n }
}

// --- network leg + policy hop (Trace Path, compute → S3 / SQS) ---

function egressOf(subnet: ArchNode): DefaultRouteKind {
  const row = subnet.meta.find((m) => m.label === 'Default route')?.value
  return classifyDefaultRoute(row ?? 'unknown')
}

function subnetIdOf(subnet: ArchNode): string {
  return subnet.id.startsWith('subnet:') ? subnet.id.slice(7) : subnet.id
}

export type NetworkLeg =
  | { status: 'blocked'; reason: string }
  | { status: 'ok'; via: string | null; note: string }

/**
 * Which path the caller's subnet takes to reach the service, and whether the
 * name resolves. Null when the facts needed were not read. Deliberately
 * minimal (no endpoint SG / private-DNS-off judgement): #926's service verdict
 * is the richer network leg once it lands.
 */
export function networkLegFor(
  service: string,
  vpc: ArchNode,
  subnet: ArchNode,
): NetworkLeg | null {
  const reach = vpc.reach
  const eps = reach?.policyEndpoints
  if (!eps) return null
  if (reach?.dnsSupport === false) {
    return { status: 'blocked', reason: DNS_SUPPORT_OFF_REASON }
  }
  const dns =
    reach?.dnsSupport === true ? 'VPC DNS support on' : 'VPC DNS flags not evaluated'
  const mine = eps.filter((e) => e.awsService && e.service === service)
  const rtb = reach?.rtbBySubnet?.[subnetIdOf(subnet)]
  const gateway = rtb
    ? mine.find((e) => e.type === 'gateway' && e.routeTableIds.includes(rtb))
    : undefined
  if (gateway) {
    return {
      status: 'ok',
      via: gateway.id,
      note: `via gateway endpoint ${gateway.id} on route table ${rtb} · ${dns}`,
    }
  }
  const iface = mine.find((e) => e.type === 'interface' && e.privateDns === true)
  if (iface && reach?.dnsHostnames !== false) {
    return {
      status: 'ok',
      via: iface.id,
      note: `via interface endpoint ${iface.id} (private DNS) · ${dns}`,
    }
  }
  const egress = egressOf(subnet)
  if (egress === 'unknown') return null
  if (egress === 'none') {
    return { status: 'blocked', reason: NO_SERVICE_PATH_REASON }
  }
  const skipped =
    iface && reach?.dnsHostnames === false
      ? ` · interface endpoint ${iface.id} private DNS cannot resolve (DNS hostnames off)`
      : ''
  return {
    status: 'ok',
    via: null,
    note: `via default route (${egress}) to the public endpoint${skipped} · ${dns}`,
  }
}

export type PolicyHop = {
  status: 'ok' | 'blocked'
  reason: string
}

function decisionNote(d: ArchPolicyDecision): string {
  return d.sids.length > 0 ? ` [${d.sids.join(', ')}]` : ''
}

const NOT_EVALUATED = 'IAM identity policy not evaluated'

/**
 * Last-mile verdict for one bucket / queue once the network leg succeeded.
 * `blocked` only on an explicit evaluator Deny (resource policy) or a
 * non-Allow (endpoint policy); anything undecidable stays ok and says so.
 */
export function policyHopFor(
  dst: ArchNode,
  service: string,
  vpcId: string,
  via: string | null,
): PolicyHop {
  const kind = service === 's3' ? 'bucket' : 'queue'
  const verdict = dst.reach?.policyVerdicts?.find(
    (v) => v.vpcId === vpcId && v.via === via,
  )
  if (!verdict) {
    return {
      status: 'ok',
      reason: `${kind} / endpoint policy not evaluated (not read) · ${NOT_EVALUATED}`,
    }
  }
  const path = via ?? 'the public endpoint'
  const { resource, endpoint } = verdict
  if (endpoint && endpoint.decision === 'explicitDeny') {
    return {
      status: 'blocked',
      reason: `${ENDPOINT_POLICY_DENY_PREFIX} ${verdict.action} on ${path}${decisionNote(endpoint)}`,
    }
  }
  if (
    endpoint &&
    endpoint.decision === 'implicitDeny' &&
    endpoint.missing.length === 0
  ) {
    return {
      status: 'blocked',
      reason: `${ENDPOINT_POLICY_DENY_PREFIX} ${verdict.action} on ${path} (no Allow statement matches)`,
    }
  }
  if (resource && resource.decision === 'explicitDeny') {
    const prefix =
      service === 's3' ? BUCKET_POLICY_DENY_PREFIX : QUEUE_POLICY_DENY_PREFIX
    return {
      status: 'blocked',
      reason: `${prefix} ${verdict.action} from ${vpcId} via ${path}${decisionNote(resource)}`,
    }
  }
  const undecided = [
    ...new Set([...(resource?.missing ?? []), ...(endpoint?.missing ?? [])]),
  ]
  const parts: string[] = []
  if (!resource && !endpoint && !verdict.notEvaluated) {
    parts.push(`no ${kind} policy or endpoint policy to evaluate`)
  }
  if (resource) parts.push(`${kind} policy: no matching Deny for ${verdict.action}`)
  if (endpoint) parts.push(`endpoint policy allows ${verdict.action}`)
  if (undecided.length > 0) {
    parts.push(`not decidable: ${undecided.join(', ')} unknown`)
  }
  if (verdict.notEvaluated) parts.push(`not evaluated: ${verdict.notEvaluated}`)
  return {
    status: 'ok',
    reason: `${parts.join(' · ')} · ${NOT_EVALUATED}`,
  }
}

export type PolicyServiceCheck = {
  network: NetworkLeg
  /** Present only when the network leg succeeded. */
  policy?: PolicyHop
}

export function policyServiceCheck(
  dst: ArchNode,
  vpc: ArchNode,
  subnet: ArchNode,
): PolicyServiceCheck | null {
  const service = policyServiceFor(dst)
  if (!service || !vpc.vpcId) return null
  const network = networkLegFor(service, vpc, subnet)
  if (!network) return null
  if (network.status === 'blocked') return { network }
  return {
    network,
    policy: policyHopFor(dst, service, vpc.vpcId, network.via),
  }
}

// --- passive VPC DNS audit ---

export type DnsRiskKind = 'dns-support-off' | 'dns-hostnames-off'

export type DnsRisk = {
  kind: DnsRiskKind
  /** The VPC node. */
  nodeId: string
  /** First dependent (compute, else RDS) so the badge shows where it hurts. */
  relatedId?: string
  severity: ArchAlertSeverity
  blockReason: string
  detail: string
}

const DNS_ALERT_META: Record<DnsRiskKind, { title: string; checkId: string }> = {
  'dns-support-off': {
    title: 'VPC DNS support off',
    checkId: 'reachability.vpc_dns_support_off',
  },
  'dns-hostnames-off': {
    title: 'VPC DNS hostnames off',
    checkId: 'reachability.vpc_dns_hostnames_off',
  },
}

export function dnsRiskLabel(kind: DnsRiskKind): string {
  return DNS_ALERT_META[kind].title
}

/**
 * `enableDnsSupport` off matters when anything runs in the VPC (compute).
 * `enableDnsHostnames` off only when something needs the private name: an
 * interface endpoint with private DNS, or an RDS instance. Unread flags and
 * VPCs nothing depends on stay quiet.
 */
export function detectVpcDnsRisks(
  nodes: readonly ArchNode[],
  computeIn: (vpc: ArchNode) => ArchNode[],
): DnsRisk[] {
  const risks: DnsRisk[] = []
  for (const vpc of nodes) {
    if (vpc.kind !== 'vpc' || !vpc.vpcId || !vpc.reach) continue
    const compute = computeIn(vpc)
    if (vpc.reach.dnsSupport === false) {
      if (compute.length === 0) continue
      risks.push({
        kind: 'dns-support-off',
        nodeId: vpc.id,
        relatedId: compute[0]?.id,
        severity: 'high',
        blockReason: DNS_SUPPORT_OFF_REASON,
        detail: `VPC ${vpc.vpcId} has enableDnsSupport off: the VPC resolver does not answer, so ${compute.length} compute resource(s) cannot resolve service hostnames, private hosted zones or endpoint names (unless a custom DNS server is set in the DHCP options, which are not read).`,
      })
      continue
    }
    if (vpc.reach.dnsHostnames !== false) continue
    const privateDns = (vpc.reach.policyEndpoints ?? []).filter(
      (e) => e.awsService && e.type === 'interface' && e.privateDns === true,
    )
    const rds = nodes.filter((n) => n.kind === 'rds' && n.vpcId === vpc.vpcId)
    if (privateDns.length === 0 && rds.length === 0) continue
    const needs = [
      ...privateDns.map((e) => `interface endpoint ${e.id} (${e.service}) private DNS`),
      ...rds.map((r) => `RDS ${r.label}`),
    ]
    risks.push({
      kind: 'dns-hostnames-off',
      nodeId: vpc.id,
      relatedId: compute[0]?.id ?? rds[0]?.id,
      severity: 'medium',
      blockReason: 'BLOCKED: VPC DNS hostnames off · private names do not resolve',
      detail: `VPC ${vpc.vpcId} has enableDnsHostnames off, so private names do not resolve inside it: ${needs.join(', ')}. Callers fall back to the public hostname (through the NAT) or fail to connect by name.`,
    })
  }
  return risks
}

export function dnsAlertsFromRisks(risks: readonly DnsRisk[]): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const r of risks) {
    const meta = DNS_ALERT_META[r.kind]
    const base: Omit<ArchNodeAlert, 'id' | 'nodeId'> = {
      source: 'reachability',
      severity: r.severity,
      title: meta.title,
      detail: r.detail,
      checkId: meta.checkId,
    }
    out.push({
      ...base,
      id: `reachability:vpc-dns:${r.kind}:${r.nodeId}`,
      nodeId: r.nodeId,
    })
    if (r.relatedId) {
      out.push({
        ...base,
        id: `reachability:vpc-dns-rel:${r.kind}:${r.relatedId}:${r.nodeId}`,
        nodeId: r.relatedId,
      })
    }
  }
  return out
}
