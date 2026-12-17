import {
  detectVpcDnsRisks,
  dnsAlertsFromRisks,
  dnsRiskLabel,
  networkLegFor,
  policyHopFor,
  type BlockedBy,
  type DnsRisk,
} from './architectureMapPolicyDeny'
import {
  defaultRouteKind,
  ec2Source,
  metaValue,
  sgAdmits,
  type SgSource,
  type SgVerdict,
} from './architectureMapReach'
import {
  detectNaclRisks,
  naclAlertsFromRisks,
  naclPathCheck,
  type NaclPathCheck,
  type NaclRisk,
} from './architectureMapNacl'
import {
  detectVpceRisks,
  POLICY_NOT_EVALUATED,
  serviceForNode,
  vpceAlertsFromRisks,
  vpceRiskLabel,
  type VpceRisk,
} from './architectureMapVpcEndpoints'
import {
  detectLambdaVpcRisks,
  lambdaServiceCheck,
  lambdaVpcAlertsFromRisks,
  lambdaVpcRiskLabel,
  type LambdaVpcRisk,
} from './architectureMapLambdaVpc'
import type {
  ArchEdge,
  ArchNode,
  ArchAlertSeverity,
  ArchNodeAlert,
  ArchNodeKind,
} from './topology'

export type TraceProtocol = 'TCP' | 'UDP'

export type TraceHopStatus = 'ok' | 'blocked' | 'pending'

export type TraceHop = {
  index: number
  nodeId: string
  label: string
  kind: ArchNodeKind | 'check'
  status: TraceHopStatus
  /** Short reason shown on canvas badge + drawer card */
  reason: string
  edgeId?: string
  /**
   * Set on a blocked hop. `policy` = the network path is open and a resource /
   * endpoint policy denies the call; absent or `network` = no path / no resolution.
   */
  blockedBy?: BlockedBy
}

export type TracePathResult = {
  sourceId: string
  destId: string
  protocol: TraceProtocol
  port: number | null
  reachable: boolean
  hops: TraceHop[]
  pathNodeIds: Set<string>
  pathEdgeIds: Set<string>
  blockedHop: TraceHop | null
}

/**
 * NLB self-connection (#922): a registered target connects to the NLB with
 * client IP preservation on and the NLB picks that same target. ALBs use
 * their own ENIs, so the same shape works there and is never flagged.
 */
export type HairpinKind = 'nlb-preserve-client-ip'

export type HairpinColocation = 'same-instance'

export type HairpinRisk = {
  kind: HairpinKind
  /** The registered instance that would call its own NLB. */
  clientId: string
  loadBalancerId: string
  targetGroupId: string | null
  blockReason: string
  colocation: HairpinColocation
  /** A traffic edge shows this instance calling the NLB. */
  confirmedCaller: boolean
  /** Instances registered in the same target group. */
  targetCount: number
}

export const NLB_LOOPBACK_REASON = 'BLOCKED: NLB preserve_client_ip loopback'
/** Target SG ingress does not admit the LB SG / subnet on the target port. */
export const SG_MISMATCH_REASON = 'BLOCKED: target SG does not allow LB SG'
/** Cross-zone off and an LB AZ has no healthy targets. */
export const CROSS_ZONE_BLACKHOLE_REASON =
  'BLOCKED: cross-zone off · empty AZ blackhole'
/** Public-claiming subnet without a 0.0.0.0/0 → IGW route (#924). */
export const FAKE_PUBLIC_REASON = 'BLOCKED: fake-public subnet'
/** Instance in a public-claiming subnet has no public IP (#924). */
export const FAKE_PUBLIC_NO_IP_REASON = 'BLOCKED: fake-public · no public IP'
/** Private subnet without any default route, or public NAT parked off an IGW route (#924). */
export const NAT_BLACKHOLE_REASON = 'BLOCKED: private egress NAT blackhole'
/** Public NAT gateway without an Elastic IP. */
export const NAT_NO_EIP_REASON = 'BLOCKED: public NAT has no Elastic IP'
export const DEST_SG_BLOCK_PREFIX = 'BLOCKED: destination SG ingress denies'

export type LbPathRiskKind = 'sg-mismatch' | 'cross-zone-empty-az'

export type LbPathRisk = {
  kind: LbPathRiskKind
  loadBalancerId: string
  targetGroupId?: string
  /** Registered target with bad ingress (SG mismatch). */
  targetId?: string
  /** Port the SG check failed on (SG mismatch). */
  port?: number
  /** AZ on the LB with no healthy targets (cross-zone off). */
  emptyAz?: string
  blockReason: string
  detail: string
}

export type SubnetEgressRiskKind =
  | 'fake-public'
  | 'fake-public-no-ip'
  | 'nat-blackhole'
  | 'nat-in-private'
  | 'nat-no-eip'

export type SubnetEgressRisk = {
  kind: SubnetEgressRiskKind
  /** Subnet, NAT or compute node carrying the finding. */
  nodeId: string
  relatedId?: string
  blockReason: string
  detail: string
}

export type TracePathOpts = {
  sourceId: string
  destId: string
  protocol?: TraceProtocol
  port?: number | null
  /** Risk for the picked source; blocks the return leg of a self-connection. */
  hairpin?: HairpinRisk | null
  /**
   * Risks computed from the full topology. Pass them when `edges` is a
   * filtered/collapsed view, which can lose the TG hop the detectors need.
   */
  lbPathRisks?: readonly LbPathRisk[]
  subnetEgressRisks?: readonly SubnetEgressRisk[]
}

const WALK_KINDS = new Set<ArchEdge['kind']>(['attach', 'route', 'traffic'])

function nodeById(
  nodes: readonly ArchNode[],
  id: string,
): ArchNode | undefined {
  return nodes.find((n) => n.id === id)
}

function hopLabel(node: ArchNode | undefined, id: string): string {
  return node?.label ?? id
}

function hopKind(node: ArchNode | undefined): ArchNodeKind | 'check' {
  return node?.kind ?? 'check'
}

function edgeRank(kind: ArchEdge['kind']): number {
  switch (kind) {
    case 'traffic':
      return 0
    case 'route':
      return 1
    case 'attach':
      return 2
    default:
      return 9
  }
}

function isLoadBalancer(kind: ArchNodeKind | undefined): boolean {
  return kind === 'alb'
}

function isCompute(kind: ArchNodeKind | undefined): boolean {
  return (
    kind === 'ec2' ||
    kind === 'ecs-cluster' ||
    kind === 'ecs-service' ||
    kind === 'lambda' ||
    kind === 'asg'
  )
}

type LbKind = 'application' | 'network' | 'gateway'

function lbKindOf(node: ArchNode | undefined): LbKind | null {
  if (!node || !isLoadBalancer(node.kind)) return null
  if (node.reach?.lbType) return node.reach.lbType
  const type = (metaValue(node, 'Type') ?? '').toLowerCase()
  if (type.startsWith('network')) return 'network'
  if (type.startsWith('gateway')) return 'gateway'
  return type ? 'application' : null
}

function portSuffix(protocol: TraceProtocol, port: number | null): string {
  if (port === null || port === undefined) return protocol
  return `${protocol}/${port}`
}

function instanceIdOf(node: ArchNode): string | null {
  if (node.id.startsWith('ec2:')) return node.id.slice(4)
  return metaValue(node, 'ID')
}

/** Node AZ, else the AZ of the subnet it sits in. Null when unknown. */
function nodeAz(
  node: ArchNode | undefined,
  nodes: readonly ArchNode[],
): string | null {
  if (!node) return null
  const fromField = node.az?.trim()
  if (fromField) return fromField.toLowerCase()
  const fromMeta = metaValue(node, 'AZ') ?? metaValue(node, 'Availability Zone')
  if (fromMeta && fromMeta !== '—') return fromMeta.toLowerCase()
  const sid = metaValue(node, 'Subnet')
  if (sid && sid !== '—') {
    const subnet = nodeById(nodes, `subnet:${sid}`)
    const az = subnet?.az?.trim() ?? metaValue(subnet, 'AZ')
    if (az && az !== '—') return az.toLowerCase()
  }
  return null
}

type WalkEdge = ArchEdge & {
  /** Reverse of an attach edge: only usable once the walk starts descending. */
  down?: boolean
}
type Adj = Map<string, WalkEdge[]>

/**
 * Attach edges are also walked in reverse, but only as a trailing descent
 * (compute → subnet → VPC → subnet → compute), never after climbing again.
 * VPC-level route edges are a summary of per-subnet routes and are skipped,
 * so a subnet without its own default route does not borrow the VPC's.
 */
function buildWalkGraph(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): Adj {
  const adj: Adj = new Map()
  const push = (from: string, edge: WalkEdge) => {
    const list = adj.get(from) ?? []
    list.push(edge)
    adj.set(from, list)
  }
  for (const e of edges) {
    if (!WALK_KINDS.has(e.kind)) continue
    if (e.kind === 'route' && nodeById(nodes, e.from)?.kind === 'vpc') continue
    push(e.from, e)
    if (e.kind === 'attach') {
      push(e.to, {
        ...e,
        id: `${e.id}~rev`,
        from: e.to,
        to: e.from,
        down: true,
      })
    }
  }
  for (const [, list] of adj) {
    list.sort(
      (a, b) =>
        edgeRank(a.kind) - edgeRank(b.kind) || a.id.localeCompare(b.id),
    )
  }
  return adj
}

/** Deterministic shortest hop walk (BFS over node × ascending/descending phase). */
function findEdgePath(
  adj: Adj,
  sourceId: string,
  destId: string,
): WalkEdge[] | null {
  if (sourceId === destId) return []
  const key = (id: string, phase: 0 | 1) => `${id}|${phase}`
  const prev = new Map<string, { via: WalkEdge; from: string }>()
  const seen = new Set<string>([key(sourceId, 0)])
  const queue: Array<{ id: string; phase: 0 | 1 }> = [
    { id: sourceId, phase: 0 },
  ]
  while (queue.length > 0) {
    const cur = queue.shift()
    if (!cur) break
    for (const edge of adj.get(cur.id) ?? []) {
      if (cur.phase === 1 && !edge.down) continue
      const phase: 0 | 1 = edge.down ? 1 : cur.phase
      const k = key(edge.to, phase)
      if (seen.has(k)) continue
      seen.add(k)
      prev.set(k, { via: edge, from: key(cur.id, cur.phase) })
      if (edge.to === destId) {
        const path: WalkEdge[] = []
        let at = k
        while (at !== key(sourceId, 0)) {
          const step = prev.get(at)
          if (!step) return null
          path.push(step.via)
          at = step.from
        }
        path.reverse()
        return path
      }
      queue.push({ id: edge.to, phase })
    }
  }
  return null
}

function realEdgeId(id: string): string {
  return id.endsWith('~rev') ? id.slice(0, -4) : id
}

function sgProtocols(
  tgProtocol: string | undefined,
  fallback: TraceProtocol,
): Array<'tcp' | 'udp'> {
  if (tgProtocol === 'TCP_UDP') return ['tcp', 'udp']
  if (tgProtocol === 'UDP') return ['udp']
  if (tgProtocol) return ['tcp']
  return [fallback === 'UDP' ? 'udp' : 'tcp']
}

type LbTargetEntry = { targetId: string; tgId: string | null }

/** Registered targets per target group; direct LB→compute edges only when no TG is drawn. */
function lbTargetEntries(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  lbId: string,
): LbTargetEntry[] {
  const out: LbTargetEntry[] = []
  const viaTg = new Set<string>()
  for (const e of edges) {
    if (e.kind !== 'traffic' || e.from !== lbId) continue
    if (nodeById(nodes, e.to)?.kind !== 'target-group') continue
    for (const t of edges) {
      if (t.kind !== 'traffic' || t.from !== e.to) continue
      if (!isCompute(nodeById(nodes, t.to)?.kind)) continue
      out.push({ targetId: t.to, tgId: e.to })
      viaTg.add(t.to)
    }
  }
  for (const e of edges) {
    if (e.kind !== 'traffic' || e.from !== lbId) continue
    if (!isCompute(nodeById(nodes, e.to)?.kind)) continue
    if (viaTg.has(e.to)) continue
    out.push({ targetId: e.to, tgId: null })
  }
  return out
}

function lbFeedingNode(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  fromId: string,
): ArchNode | undefined {
  const from = nodeById(nodes, fromId)
  if (isLoadBalancer(from?.kind)) return from
  if (from?.kind !== 'target-group') return undefined
  for (const e of edges) {
    if (e.kind !== 'traffic' || e.to !== fromId) continue
    const lb = nodeById(nodes, e.from)
    if (isLoadBalancer(lb?.kind)) return lb
  }
  return undefined
}

function lbSource(lb: ArchNode): SgSource | null {
  const ids = lb.reach?.securityGroupIds
  if (!ids || ids.length === 0) return null
  return { groupIds: ids, cidrs: lb.reach?.lbSubnetCidrs ?? null }
}

/** Ports the LB talks to on a target: traffic port, plus a numeric health-check port. */
function tgPorts(tg: ArchNode | undefined): number[] {
  const traffic = tg?.reach?.trafficPort
  if (traffic === undefined) return []
  const out = [traffic]
  const hc = Number.parseInt(tg?.reach?.healthCheckPort ?? '', 10)
  if (Number.isInteger(hc) && hc !== traffic) out.push(hc)
  return out
}

/**
 * SG ingress on the target for LB traffic: real rules from
 * DescribeSecurityGroups, LB SG or LB subnet CIDR as source.
 */
function lbToTargetVerdict(
  lb: ArchNode,
  tg: ArchNode | undefined,
  target: ArchNode,
): { verdict: SgVerdict; port: number } | null {
  const rules = target.reach?.sgIngress
  const source = lbSource(lb)
  const ports = tgPorts(tg)
  if (!rules || !source || ports.length === 0) return null
  const protocols = sgProtocols(tg?.reach?.tgProtocol, 'TCP')
  let unknown: number | null = null
  for (const port of ports) {
    for (const protocol of protocols) {
      const v = sgAdmits(rules, source, protocol, port)
      if (v === 'no') return { verdict: 'no', port }
      if (v === 'unknown') unknown = port
    }
  }
  return unknown === null
    ? { verdict: 'yes', port: ports[0] ?? 0 }
    : { verdict: 'unknown', port: unknown }
}

function crossZoneEffective(
  lb: ArchNode,
  tg: ArchNode | undefined,
): boolean | null {
  const tgValue = tg?.reach?.tgCrossZone
  if (tgValue === 'true') return true
  if (tgValue === 'false') return false
  return lb.reach?.lbCrossZone ?? null
}

/**
 * Real-data checks for ALB/target SG mismatch and cross-zone empty AZ (#923).
 * Missing facts (unknown AZ, SGs not read) skip the check instead of flagging.
 */
export function detectLbPathRisks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): LbPathRisk[] {
  const risks: LbPathRisk[] = []
  const seen = new Set<string>()
  const push = (risk: LbPathRisk) => {
    const key = [
      risk.kind,
      risk.loadBalancerId,
      risk.targetGroupId ?? '',
      risk.targetId ?? '',
      risk.emptyAz ?? '',
    ].join('|')
    if (seen.has(key)) return
    seen.add(key)
    risks.push(risk)
  }

  for (const lb of nodes.filter((n) => isLoadBalancer(n.kind))) {
    const entries = lbTargetEntries(nodes, edges, lb.id)

    for (const { targetId, tgId } of entries) {
      const target = nodeById(nodes, targetId)
      if (!target || target.kind !== 'ec2') continue
      const tg = tgId ? nodeById(nodes, tgId) : undefined
      const res = lbToTargetVerdict(lb, tg, target)
      if (res?.verdict !== 'no') continue
      const lbSgs = lb.reach?.securityGroupIds ?? []
      push({
        kind: 'sg-mismatch',
        loadBalancerId: lb.id,
        ...(tgId ? { targetGroupId: tgId } : {}),
        targetId,
        port: res.port,
        blockReason: SG_MISMATCH_REASON,
        detail: `Target ${target.label} ingress admits neither LB SG (${lbSgs.join(', ')}) nor the LB subnets on TCP ${res.port} — checked against DescribeSecurityGroups rules.`,
      })
    }

    const tgIds = [...new Set(entries.map((e) => e.tgId))]
    for (const tgId of tgIds) {
      const tg = tgId ? nodeById(nodes, tgId) : undefined
      if (crossZoneEffective(lb, tg) !== false) continue
      const zones = (lb.reach?.lbZones ?? []).map((z) => z.toLowerCase())
      if (zones.length === 0) continue
      const members = entries.filter((e) => e.tgId === tgId)
      const healthyAz = new Set<string>()
      let azUnknown = false
      for (const { targetId } of members) {
        const target = nodeById(nodes, targetId)
        if (!target) continue
        const iid = instanceIdOf(target)
        const state = iid ? tg?.reach?.targetStates?.[iid] : undefined
        if (state !== undefined && state !== 'healthy') continue
        const az = nodeAz(target, nodes)
        if (az) healthyAz.add(az)
        else azUnknown = true
      }
      // No healthy target anywhere: the LB fails open across all targets.
      if (azUnknown || members.length === 0 || healthyAz.size === 0) continue
      for (const az of zones) {
        if (healthyAz.has(az)) continue
        push({
          kind: 'cross-zone-empty-az',
          loadBalancerId: lb.id,
          ...(tgId ? { targetGroupId: tgId } : {}),
          emptyAz: az,
          blockReason: CROSS_ZONE_BLACKHOLE_REASON,
          detail: `Cross-zone load balancing is off${tg ? ` for ${tg.label}` : ''} and AZ ${az} has no healthy targets — clients still using that AZ's LB node (stale DNS, zonal endpoints) blackhole.`,
        })
      }
    }
  }
  return risks
}

function claimsPublicSubnet(node: ArchNode | undefined): boolean {
  if (!node || node.kind !== 'subnet') return false
  return (
    metaValue(node, 'Named public') === 'yes' ||
    metaValue(node, 'Map public IP') === 'yes'
  )
}

/** Only EC2 reports a real public IP; other kinds are not judged. */
function missingPublicIp(node: ArchNode): boolean {
  if (node.kind !== 'ec2') return false
  if (node.status && node.status !== 'running') return false
  const raw = (metaValue(node, 'Public IP') ?? '').trim()
  return !raw || raw === '—' || raw.toLowerCase() === 'none'
}

function subnetNodeForCompute(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  computeId: string,
): ArchNode | undefined {
  const compute = nodeById(nodes, computeId)
  const sid = metaValue(compute, 'Subnet')
  if (sid && sid !== '—') {
    const direct = nodeById(nodes, `subnet:${sid}`) ?? nodeById(nodes, sid)
    if (direct?.kind === 'subnet') return direct
  }
  for (const e of edges) {
    if (e.kind !== 'attach') continue
    if (e.from === computeId) {
      const to = nodeById(nodes, e.to)
      if (to?.kind === 'subnet') return to
    }
    if (e.to === computeId) {
      const from = nodeById(nodes, e.from)
      if (from?.kind === 'subnet') return from
    }
  }
  return undefined
}

function natHostSubnet(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  nat: ArchNode,
): ArchNode | undefined {
  const sid = metaValue(nat, 'Subnet')
  if (sid && sid !== '—') {
    const direct = nodeById(nodes, `subnet:${sid}`) ?? nodeById(nodes, sid)
    if (direct?.kind === 'subnet') return direct
  }
  for (const e of edges) {
    if (e.kind !== 'attach') continue
    if (e.from === nat.id) {
      const to = nodeById(nodes, e.to)
      if (to?.kind === 'subnet') return to
    }
    if (e.to === nat.id) {
      const from = nodeById(nodes, e.from)
      if (from?.kind === 'subnet') return from
    }
  }
  return undefined
}

/**
 * Route-table / NAT / public-IP checks (#924). A private NAT gateway is valid
 * without an IGW route or EIP; any non-blackhole default target (NAT, TGW,
 * ENI, peering, …) counts as egress for a private subnet.
 */
export function detectSubnetEgressRisks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): SubnetEgressRisk[] {
  const risks: SubnetEgressRisk[] = []
  const seen = new Set<string>()
  const push = (risk: SubnetEgressRisk) => {
    const key = `${risk.kind}|${risk.nodeId}|${risk.relatedId ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    risks.push(risk)
  }

  for (const subnet of nodes.filter((n) => n.kind === 'subnet')) {
    const publicClaim = claimsPublicSubnet(subnet)
    const route = defaultRouteKind(subnet)

    if (publicClaim && route !== 'igw' && route !== 'unknown') {
      push({
        kind: 'fake-public',
        nodeId: subnet.id,
        blockReason: FAKE_PUBLIC_REASON,
        detail: `Subnet is named/tagged public (or MapPublicIpOnLaunch) but its route table default is ${metaValue(subnet, 'Default route') ?? 'none'}, not an IGW — classic fake-public timeout.`,
      })
    }

    if (!publicClaim && route === 'none') {
      const attached = nodes.filter(
        (n) =>
          isCompute(n.kind) &&
          subnetNodeForCompute(nodes, edges, n.id)?.id === subnet.id,
      )
      if (attached.length > 0) {
        push({
          kind: 'nat-blackhole',
          nodeId: subnet.id,
          relatedId: attached[0]?.id,
          blockReason: NAT_BLACKHOLE_REASON,
          detail:
            'Private subnet has no usable 0.0.0.0/0 route (none, or a blackhole) — egress blackholes with a green deploy.',
        })
      }
    }
  }

  for (const nat of nodes.filter((n) => n.kind === 'nat')) {
    if (nat.reach?.natConnectivity !== 'public') continue
    const host = natHostSubnet(nodes, edges, nat)
    const hostRoute = host ? defaultRouteKind(host) : 'unknown'
    if (host && hostRoute !== 'igw' && hostRoute !== 'unknown') {
      push({
        kind: 'nat-in-private',
        nodeId: nat.id,
        relatedId: host.id,
        blockReason: NAT_BLACKHOLE_REASON,
        detail: `Public NAT ${nat.label} sits in subnet ${host.label} without a 0.0.0.0/0 → IGW route — it cannot reach the Internet.`,
      })
    }
    if (nat.reach.natHasEip === false) {
      push({
        kind: 'nat-no-eip',
        nodeId: nat.id,
        blockReason: NAT_NO_EIP_REASON,
        detail: `Public NAT ${nat.label} has no Elastic IP address — it cannot source Internet traffic.`,
      })
    }
  }

  for (const compute of nodes.filter((n) => missingPublicIp(n))) {
    const subnet = subnetNodeForCompute(nodes, edges, compute.id)
    if (!subnet || !claimsPublicSubnet(subnet)) continue
    // Targets behind an LB are reached over private IPs; no public IP is normal.
    const behindLb = edges.some(
      (e) =>
        e.kind === 'traffic' &&
        e.to === compute.id &&
        (nodeById(nodes, e.from)?.kind === 'target-group' ||
          isLoadBalancer(nodeById(nodes, e.from)?.kind)),
    )
    if (behindLb) continue
    push({
      kind: 'fake-public-no-ip',
      nodeId: compute.id,
      relatedId: subnet.id,
      blockReason: FAKE_PUBLIC_NO_IP_REASON,
      detail: `Instance in public-looking subnet ${subnet.label} has no public IP — inbound from the Internet never lands.`,
    })
  }

  return risks
}

/** NACL ephemeral-port trap on subnets that have compute mapped into them (#925). */
export function detectNaclPathRisks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): NaclRisk[] {
  if (!nodes.some((n) => n.kind === 'subnet' && n.reach?.naclEntries)) return []
  const firstBySubnet = new Map<string, ArchNode>()
  for (const n of nodes) {
    if (!isCompute(n.kind)) continue
    const sid = subnetNodeForCompute(nodes, edges, n.id)?.id
    if (sid && !firstBySubnet.has(sid)) firstBySubnet.set(sid, n)
  }
  return detectNaclRisks(nodes, (subnet) => firstBySubnet.get(subnet.id))
}

/** VPC endpoint traps on subnets / callers with compute mapped into them (#926). */
export function detectVpceRisksOnMap(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): VpceRisk[] {
  if (!nodes.some((n) => n.kind === 'vpc' && n.reach?.vpcEndpoints)) return []
  const computeBySubnet = new Map<string, ArchNode[]>()
  for (const n of nodes) {
    if (!isCompute(n.kind)) continue
    const sid = subnetNodeForCompute(nodes, edges, n.id)?.id
    if (!sid) continue
    computeBySubnet.set(sid, [...(computeBySubnet.get(sid) ?? []), n])
  }
  return detectVpceRisks(
    nodes,
    (vpc) =>
      nodes.filter((n) => n.kind === 'subnet' && n.vpcId === vpc.vpcId),
    (subnet) => computeBySubnet.get(subnet.id) ?? [],
  )
}

/** VPC DNS flags (`enableDnsSupport` / `enableDnsHostnames`) with compute or private-name users behind them (#929). */
export function detectVpcDnsRisksOnMap(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): DnsRisk[] {
  if (!nodes.some((n) => n.kind === 'vpc' && n.reach)) return []
  const computeByVpc = new Map<string, ArchNode[]>()
  for (const n of nodes) {
    if (!isCompute(n.kind)) continue
    const vpcId = subnetNodeForCompute(nodes, edges, n.id)?.vpcId
    if (!vpcId) continue
    computeByVpc.set(vpcId, [...(computeByVpc.get(vpcId) ?? []), n])
  }
  return detectVpcDnsRisks(
    nodes,
    (vpc) => (vpc.vpcId ? (computeByVpc.get(vpc.vpcId) ?? []) : []),
  )
}

/**
 * Compute → S3 bucket / SQS queue node has no topology edge. Judged on the
 * caller's subnet: network leg first (name resolves, DescribeVpcEndpoints +
 * route tables, #926), then — only once that succeeded — the bucket / queue /
 * endpoint policy for the path it took (#929). A blocked hop says which.
 */
function serviceTrace(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  src: ArchNode | undefined,
  dst: ArchNode | undefined,
  protocol: TraceProtocol,
  port: number | null,
): TracePathResult | null {
  const service = serviceForNode(dst)
  if (!src || !dst || !service || !isCompute(src.kind)) return null
  const subnet = subnetNodeForCompute(nodes, edges, src.id)
  const vpc = subnet?.vpcId ? nodeById(nodes, `vpc:${subnet.vpcId}`) : undefined
  if (!subnet || !vpc || !vpc.vpcId) return null
  const net = networkLegFor(service, { vpc, subnet, caller: src })
  if (!net) return null

  const attach = edges.find(
    (e) => e.kind === 'attach' && e.from === src.id && e.to === subnet.id,
  )
  const toVpc = edges.find(
    (e) => e.kind === 'attach' && e.from === subnet.id && e.to === vpc.id,
  )
  const networkCause: BlockedBy = 'network'
  const policyCause: BlockedBy = 'policy'
  const policyFactsRead = dst.reach?.policyVerdicts !== undefined
  const netNode = net.status === 'blocked' && net.at === 'vpc' ? vpc : dst
  const hops: TraceHop[] = [
    {
      index: 1,
      nodeId: src.id,
      label: hopLabel(src, src.id),
      kind: hopKind(src),
      status: 'ok',
      reason: `Source · ${portSuffix(protocol, port)}`,
    },
    {
      index: 2,
      nodeId: subnet.id,
      label: hopLabel(subnet, subnet.id),
      kind: hopKind(subnet),
      status: 'ok',
      reason: `Caller subnet · default route ${metaValue(subnet, 'Default route') ?? 'unknown'} · SG / NACL / port not evaluated`,
      ...(attach ? { edgeId: attach.id } : {}),
    },
    {
      index: 3,
      nodeId: netNode.id,
      label: hopLabel(netNode, netNode.id),
      kind: hopKind(netNode),
      status: net.status,
      reason:
        net.status === 'blocked'
          ? net.reason
          : policyFactsRead
            ? `Network path open: ${net.path} · SG / NACL not evaluated`
            : `${net.path} · ${POLICY_NOT_EVALUATED}`,
      ...(net.status === 'blocked' ? { blockedBy: networkCause } : {}),
      ...(net.status === 'blocked' && net.at === 'vpc' && toVpc
        ? { edgeId: toVpc.id }
        : {}),
    },
  ]
  if (net.status === 'ok' && policyFactsRead) {
    const policy = policyHopFor(dst, service, vpc.vpcId, net.via)
    hops.push({
      index: 4,
      nodeId: dst.id,
      label: hopLabel(dst, dst.id),
      kind: hopKind(dst),
      status: policy.status,
      reason: policy.reason,
      ...(policy.status === 'blocked' ? { blockedBy: policyCause } : {}),
    })
  }
  const blockedHop = hops.find((h) => h.status === 'blocked') ?? null
  return {
    sourceId: src.id,
    destId: dst.id,
    protocol,
    port,
    reachable: !blockedHop,
    hops,
    pathNodeIds: new Set(hops.map((h) => h.nodeId)),
    pathEdgeIds: new Set(
      hops.map((h) => h.edgeId).filter((id): id is string => Boolean(id)),
    ),
    blockedHop,
  }
}

/**
 * VPC-attached Lambda → S3 bucket / SQS queue node has no topology edge; it is
 * judged on the function's subnets: NAT route, else an endpoint (#927).
 */
function lambdaServiceTrace(
  nodes: readonly ArchNode[],
  src: ArchNode | undefined,
  dst: ArchNode | undefined,
  protocol: TraceProtocol,
  port: number | null,
): TracePathResult | null {
  const service = serviceForNode(dst)
  if (!src || !dst || !service || src.kind !== 'lambda') return null
  const check = lambdaServiceCheck(nodes, src, service)
  if (!check) return null
  const { subnet } = check
  const hops: TraceHop[] = [
    {
      index: 1,
      nodeId: src.id,
      label: hopLabel(src, src.id),
      kind: hopKind(src),
      status: 'ok',
      reason: `Source · ${portSuffix(protocol, port)}`,
    },
    {
      index: 2,
      nodeId: subnet.id,
      label: hopLabel(subnet, subnet.id),
      kind: hopKind(subnet),
      status: 'ok',
      reason: `Lambda subnet · default route ${metaValue(subnet, 'Default route') ?? 'unknown'} · SG / NACL / port not evaluated`,
    },
    {
      index: 3,
      nodeId: dst.id,
      label: hopLabel(dst, dst.id),
      kind: hopKind(dst),
      status: check.status,
      reason: check.status === 'blocked' ? check.reason : check.note,
    },
  ]
  const blockedHop = hops.find((h) => h.status === 'blocked') ?? null
  return {
    sourceId: src.id,
    destId: dst.id,
    protocol,
    port,
    reachable: !blockedHop,
    hops,
    pathNodeIds: new Set(hops.map((h) => h.nodeId)),
    pathEdgeIds: new Set(),
    blockedHop,
  }
}

function isInternetHop(node: ArchNode | undefined): boolean {
  if (!node) return false
  return (
    node.kind === 'igw' ||
    node.kind === 'nat' ||
    node.kind === 'users' ||
    node.id === 'users'
  )
}

function preferEgressRisk(
  risks: readonly SubnetEgressRisk[],
): SubnetEgressRisk | undefined {
  return (
    risks.find((r) => r.kind !== 'fake-public-no-ip') ??
    risks.find((r) => r.kind === 'fake-public-no-ip')
  )
}

function subnetEgressBlockReason(
  from: ArchNode | undefined,
  to: ArchNode | undefined,
  fromId: string,
  toId: string,
  sourceId: string,
  risks: readonly SubnetEgressRisk[],
): string | null {
  if (risks.length === 0) return null

  const touches = (id: string) =>
    risks.filter((r) => r.nodeId === id || r.relatedId === id)
  const sourceRisks = touches(sourceId)
  const fromRisks = touches(fromId)
  const toRisks = touches(toId)

  // Entering a risked subnet — stamp the subnet finding (not the no-IP facet).
  if (to?.kind === 'subnet') {
    const hit = preferEgressRisk(toRisks.filter((r) => r.nodeId === toId))
    if (
      hit &&
      (isCompute(from?.kind) || from?.kind === 'nat' || isInternetHop(from))
    ) {
      return hit.blockReason
    }
  }

  // Landing on a risked NAT.
  if (to?.kind === 'nat') {
    const hit = preferEgressRisk([
      ...toRisks.filter((r) => r.nodeId === toId),
      ...fromRisks,
      ...sourceRisks,
    ])
    if (hit) return hit.blockReason
  }

  // Leaving a risked subnet / compute toward IGW / NAT / Internet.
  if (isInternetHop(to)) {
    const hit = preferEgressRisk([...fromRisks, ...sourceRisks, ...toRisks])
    if (
      hit &&
      (from?.kind === 'subnet' ||
        isCompute(from?.kind) ||
        from?.kind === 'nat' ||
        isInternetHop(from))
    ) {
      return hit.blockReason
    }
  }

  // Inbound Internet → compute with no public IP on a public-looking subnet.
  if (
    isInternetHop(from) &&
    isCompute(to?.kind) &&
    toRisks.some((r) => r.kind === 'fake-public-no-ip' && r.nodeId === toId)
  ) {
    return FAKE_PUBLIC_NO_IP_REASON
  }

  return null
}

function lbPathBlockReason(
  from: ArchNode | undefined,
  to: ArchNode | undefined,
  toId: string,
  fromId: string,
  source: ArchNode | undefined,
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  risks: readonly LbPathRisk[],
): string | null {
  if (risks.length === 0) return null

  // LB / TG → target: SG mismatch on the registered target.
  if (
    (isLoadBalancer(from?.kind) || from?.kind === 'target-group') &&
    isCompute(to?.kind)
  ) {
    const lb = lbFeedingNode(nodes, edges, fromId)
    const hit = risks.find(
      (r) =>
        r.kind === 'sg-mismatch' &&
        r.loadBalancerId === lb?.id &&
        r.targetId === toId &&
        (from?.kind !== 'target-group' || r.targetGroupId === fromId),
    )
    if (hit) return hit.blockReason
  }

  // Client lands on an LB node whose AZ has no healthy targets (cross-zone off).
  if (isLoadBalancer(to?.kind)) {
    const sourceAz = nodeAz(source, nodes)
    const hit = risks.find(
      (r) =>
        r.kind === 'cross-zone-empty-az' &&
        r.loadBalancerId === toId &&
        sourceAz !== null &&
        r.emptyAz === sourceAz,
    )
    if (hit) return hit.blockReason
  }

  return null
}

/**
 * SG ingress on the hop's destination, from real rules. Null = not evaluated
 * (no rules read, no port, or the source's groups/IP are unknown).
 */
function destinationSgCheck(
  from: ArchNode | undefined,
  to: ArchNode | undefined,
  isFinalHop: boolean,
  source: ArchNode | undefined,
  protocol: TraceProtocol,
  port: number | null,
): { verdict: SgVerdict; port: number; protocol: 'tcp' | 'udp' } | null {
  if (!to || port === null) return null
  const rules = to.reach?.sgIngress
  if (!rules) return null
  const proto = protocol === 'UDP' ? 'udp' : 'tcp'

  // Client → LB listener.
  if (isLoadBalancer(to.kind) && isCompute(from?.kind)) {
    const src = ec2Source(from)
    return src
      ? { verdict: sgAdmits(rules, src, proto, port), port, protocol: proto }
      : null
  }
  if (isLoadBalancer(to.kind) && from?.kind === 'users') {
    return {
      verdict: sgAdmits(rules, { groupIds: [], cidrs: null, internet: true }, proto, port),
      port,
      protocol: proto,
    }
  }
  // Local VPC delivery to the picked destination instance (LB legs use the TG port).
  if (
    to.kind === 'ec2' &&
    isFinalHop &&
    !isLoadBalancer(from?.kind) &&
    from?.kind !== 'target-group'
  ) {
    const src = ec2Source(source)
    return src
      ? { verdict: sgAdmits(rules, src, proto, port), port, protocol: proto }
      : null
  }
  return null
}

/**
 * NLB self-connection candidates: registered targets whose target group
 * preserves the client IP (attribute, else the AWS default for the target type).
 */
export function detectHairpinRisks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): HairpinRisk[] {
  const risks: HairpinRisk[] = []
  // AWS documents NAT loopback only for internal NLBs; unknown scheme is skipped.
  for (const lb of nodes.filter(
    (n) => lbKindOf(n) === 'network' && n.reach?.lbScheme === 'internal',
  )) {
    const entries = lbTargetEntries(nodes, edges, lb.id)
    for (const { targetId, tgId } of entries) {
      const target = nodeById(nodes, targetId)
      if (target?.kind !== 'ec2') continue
      const tg = tgId ? nodeById(nodes, tgId) : undefined
      if (tg?.reach?.preserveClientIp !== true) continue
      const confirmedCaller = edges.some(
        (e) => e.kind === 'traffic' && e.from === targetId && e.to === lb.id,
      )
      risks.push({
        kind: 'nlb-preserve-client-ip',
        clientId: targetId,
        loadBalancerId: lb.id,
        targetGroupId: tgId,
        blockReason: NLB_LOOPBACK_REASON,
        colocation: 'same-instance',
        confirmedCaller,
        targetCount: entries.filter((e) => e.tgId === tgId).length,
      })
    }
  }
  return risks
}

/** Risk for the picked source instance, or null. */
export function pickHairpinRisk(
  risks: readonly HairpinRisk[],
  sourceId: string | null,
  destId: string | null,
): HairpinRisk | null {
  if (!sourceId) return null
  const own = risks.filter((r) => r.clientId === sourceId)
  return (
    own.find((r) => destId !== null && r.clientId === destId) ??
    own[0] ??
    null
  )
}

function describeHop(
  edge: ArchEdge,
  protocol: TraceProtocol,
  port: number | null,
  sg: { verdict: SgVerdict; port: number } | null,
  nacl: NaclPathCheck | null = null,
): string {
  const proto = portSuffix(protocol, port)
  const naclNote = nacl?.status === 'ok' ? nacl.note : 'NACL not evaluated'
  const sgNote =
    sg?.verdict === 'yes'
      ? `destination SG ingress allows ${proto} · ${naclNote}`
      : sg?.verdict === 'unknown'
        ? `destination SG undecidable (prefix list / partial CIDR) · ${naclNote}`
        : nacl?.status === 'ok'
          ? `SG / port not evaluated · ${naclNote}`
          : 'SG / NACL / port not evaluated'
  switch (edge.kind) {
    case 'route':
      return `Route edge · ${sgNote} · ${edge.proof}`
    case 'attach':
      return `Attachment / local hop · ${sgNote} · ${edge.proof}`
    default:
      return `Graph link · ${sgNote} · ${edge.proof}`
  }
}

/**
 * Trace Path over LocalEmu graph metadata already on the architecture map.
 * It walks proven edges and evaluates only what is read from live data
 * (destination SG ingress, LB/target SG, cross-zone, routes, NAT, hairpin);
 * every other check is said to be not evaluated. Does not call Network Insights.
 */
export function traceArchitecturePath(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  opts: TracePathOpts,
): TracePathResult {
  const protocol = opts.protocol ?? 'TCP'
  const port = opts.port ?? null
  const { sourceId, destId, hairpin } = opts
  const lbPathRisks = opts.lbPathRisks ?? detectLbPathRisks(nodes, edges)
  const subnetEgressRisks =
    opts.subnetEgressRisks ?? detectSubnetEgressRisks(nodes, edges)

  const base = { sourceId, destId, protocol, port }

  if (!sourceId || !destId) {
    return {
      ...base,
      reachable: false,
      hops: [],
      pathNodeIds: new Set(),
      pathEdgeIds: new Set(),
      blockedHop: null,
    }
  }

  const adj = buildWalkGraph(nodes, edges)
  const src = nodeById(nodes, sourceId)
  const selfConnect =
    sourceId === destId && hairpin?.clientId === sourceId ? hairpin : null

  let path: WalkEdge[] | null
  // The client → NLB leg is a call, not a topology edge, when no traffic edge exists.
  let assumedCallerHop: string | null = null
  if (selfConnect) {
    const toLb = findEdgePath(adj, sourceId, selfConnect.loadBalancerId)
    const fromLb = findEdgePath(adj, selfConnect.loadBalancerId, sourceId)
    if (toLb === null) assumedCallerHop = selfConnect.loadBalancerId
    path = fromLb ? [...(toLb ?? []), ...fromLb] : null
  } else if (sourceId === destId) {
    path = []
  } else {
    path = findEdgePath(adj, sourceId, destId)
  }

  if (path === null) {
    const dst = nodeById(nodes, destId)
    const viaLambda = lambdaServiceTrace(nodes, src, dst, protocol, port)
    if (viaLambda) return viaLambda
    // A VPC-attached Lambda that lambdaServiceTrace cannot judge is not a plain caller.
    if (!src?.reach?.lambdaVpc) {
      const viaService = serviceTrace(nodes, edges, src, dst, protocol, port)
      if (viaService) return viaService
    }
    const hops: TraceHop[] = [
      {
        index: 1,
        nodeId: sourceId,
        label: hopLabel(src, sourceId),
        kind: hopKind(src),
        status: 'ok',
        reason: `Source · ${portSuffix(protocol, port)}`,
      },
      {
        index: 2,
        nodeId: destId,
        label: hopLabel(dst, destId),
        kind: hopKind(dst),
        status: 'blocked',
        reason: 'BLOCKED: no proven route in topology',
      },
    ]
    return {
      ...base,
      reachable: false,
      hops,
      pathNodeIds: new Set([sourceId, destId]),
      pathEdgeIds: new Set(),
      blockedHop: hops[1] ?? null,
    }
  }

  const hops: TraceHop[] = []
  let index = 1
  hops.push({
    index: index++,
    nodeId: sourceId,
    label: hopLabel(src, sourceId),
    kind: hopKind(src),
    status: 'ok',
    reason: `Source · ${portSuffix(protocol, port)}`,
  })
  if (assumedCallerHop) {
    const lb = nodeById(nodes, assumedCallerHop)
    hops.push({
      index: index++,
      nodeId: assumedCallerHop,
      label: hopLabel(lb, assumedCallerHop),
      kind: hopKind(lb),
      status: 'ok',
      reason: `Instance connects to its own NLB VIP · assumed caller, no traffic edge · ${portSuffix(protocol, port)}`,
    })
  }

  for (const [i, edge] of path.entries()) {
    const from = nodeById(nodes, edge.from)
    const to = nodeById(nodes, edge.to)
    const isFinalHop = i === path.length - 1

    const selfLegBlocked =
      selfConnect !== null &&
      edge.to === selfConnect.clientId &&
      (edge.from === selfConnect.loadBalancerId ||
        from?.kind === 'target-group')
        ? NLB_LOOPBACK_REASON
        : null

    const sg = destinationSgCheck(from, to, isFinalHop, src, protocol, port)
    const sgBlocked =
      sg?.verdict === 'no'
        ? `${DEST_SG_BLOCK_PREFIX} ${sg.protocol.toUpperCase()}/${sg.port}`
        : null
    const nacl =
      to?.kind === 'ec2' &&
      isFinalHop &&
      !isLoadBalancer(from?.kind) &&
      from?.kind !== 'target-group'
        ? naclPathCheck({
            source: src,
            dest: to,
            subnetOf: (n) => subnetNodeForCompute(nodes, edges, n.id),
            protocol,
            port,
          })
        : null

    const blockedReason =
      selfLegBlocked ??
      lbPathBlockReason(
        from,
        to,
        edge.to,
        edge.from,
        src,
        nodes,
        edges,
        lbPathRisks,
      ) ??
      subnetEgressBlockReason(
        from,
        to,
        edge.from,
        edge.to,
        sourceId,
        subnetEgressRisks,
      ) ??
      sgBlocked ??
      (nacl?.status === 'blocked' ? nacl.reason : null)

    const lbForTarget =
      (isLoadBalancer(from?.kind) || from?.kind === 'target-group') &&
      isCompute(to?.kind)
        ? lbFeedingNode(nodes, edges, edge.from)
        : undefined
    const targetCheck =
      lbForTarget && to?.kind === 'ec2'
        ? lbToTargetVerdict(
            lbForTarget,
            from?.kind === 'target-group' ? from : undefined,
            to,
          )
        : null

    const status: TraceHopStatus = blockedReason ? 'blocked' : 'ok'
    hops.push({
      index: index++,
      nodeId: edge.to,
      label: hopLabel(to, edge.to),
      kind: hopKind(to),
      status,
      reason:
        blockedReason ??
        describeHop(edge, protocol, port, targetCheck ?? sg, nacl),
      edgeId: realEdgeId(edge.id),
    })
    if (status === 'blocked') break
  }

  const blockedHop = hops.find((h) => h.status === 'blocked') ?? null
  return {
    ...base,
    reachable: !blockedHop,
    hops,
    pathNodeIds: new Set(hops.map((h) => h.nodeId)),
    pathEdgeIds: new Set(
      hops.map((h) => h.edgeId).filter((id): id is string => Boolean(id)),
    ),
    blockedHop,
  }
}

/**
 * Static badges only for confirmed callers (a traffic edge from the target to
 * its own NLB). A registered target alone is common and harmless until it
 * calls the VIP, so it is left to Trace Path (explicit A=B pick).
 */
export function hairpinAlertsFromRisks(
  risks: readonly HairpinRisk[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  const byLb = new Map<string, HairpinRisk[]>()
  for (const r of risks) {
    if (!r.confirmedCaller) continue
    const list = byLb.get(r.loadBalancerId) ?? []
    list.push(r)
    byLb.set(r.loadBalancerId, list)
    out.push({
      id: `reachability:hairpin:${r.clientId}:${r.loadBalancerId}`,
      source: 'reachability',
      severity: 'high',
      title: 'NLB self-connection drop',
      detail: `Instance calls an NLB it is registered behind with client IP preservation on — when the NLB picks this same instance (${r.targetCount} target(s) in the group) the connection drops. Trace Path stamps ${NLB_LOOPBACK_REASON}.`,
      checkId: 'reachability.nlb_preserve_client_ip',
      nodeId: r.clientId,
    })
  }
  for (const [lbId, list] of byLb) {
    out.push({
      id: `reachability:hairpin-lb:${lbId}`,
      source: 'reachability',
      severity: 'high',
      title: 'NLB self-connection drop',
      detail: `${list.length} registered instance(s) call this NLB with client IP preservation on.`,
      checkId: 'reachability.nlb_preserve_client_ip',
      nodeId: lbId,
    })
  }
  return out
}

/** Merge alerts onto nodes; alerts are unique by `id` (several per checkId allowed). */
export function mergeNodeAlerts(
  nodes: readonly ArchNode[],
  alerts: readonly ArchNodeAlert[],
): ArchNode[] {
  if (alerts.length === 0) return [...nodes]
  const byNode = new Map<string, ArchNodeAlert[]>()
  for (const a of alerts) {
    const list = byNode.get(a.nodeId) ?? []
    list.push(a)
    byNode.set(a.nodeId, list)
  }
  return nodes.map((n) => {
    const extra = byNode.get(n.id)
    if (!extra || extra.length === 0) return n
    const merged = [...(n.alerts ?? [])]
    for (const a of extra) {
      if (merged.some((x) => x.id === a.id)) continue
      merged.push(a)
    }
    return { ...n, alerts: merged }
  })
}

export function lbPathAlertsFromRisks(
  risks: readonly LbPathRisk[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const r of risks) {
    const mismatch = r.kind === 'sg-mismatch'
    // DNS normally stops answering for an empty AZ, so only stale clients blackhole.
    const severity: ArchAlertSeverity = mismatch ? 'high' : 'medium'
    const title = mismatch
      ? 'ALB/target SG mismatch'
      : 'Cross-zone empty AZ blackhole'
    const checkId = mismatch
      ? 'reachability.alb_target_sg_mismatch'
      : 'reachability.cross_zone_empty_az'
    const unique = [r.targetGroupId ?? '', r.targetId ?? '', r.emptyAz ?? '']
      .filter(Boolean)
      .join(':')
    out.push({
      id: `reachability:lb-path:${r.kind}:${r.loadBalancerId}:${unique}`,
      source: 'reachability',
      severity,
      title,
      detail: r.detail,
      checkId,
      nodeId: r.loadBalancerId,
    })
    if (r.targetId) {
      out.push({
        id: `reachability:lb-path-tgt:${r.kind}:${r.targetId}:${r.loadBalancerId}:${r.targetGroupId ?? ''}`,
        source: 'reachability',
        severity,
        title,
        detail: r.detail,
        checkId,
        nodeId: r.targetId,
      })
    }
  }
  return out
}

export function subnetEgressAlertsFromRisks(
  risks: readonly SubnetEgressRisk[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const r of risks) {
    const meta = egressAlertMeta(r.kind)
    const base: Pick<
      ArchNodeAlert,
      'source' | 'severity' | 'title' | 'detail' | 'checkId'
    > = {
      source: 'reachability',
      severity: meta.severity,
      title: meta.title,
      detail: r.detail,
      checkId: meta.checkId,
    }
    out.push({
      ...base,
      id: `reachability:subnet-egress:${r.kind}:${r.nodeId}:${r.relatedId ?? ''}`,
      nodeId: r.nodeId,
    })
    if (r.relatedId && meta.alsoRelated) {
      out.push({
        ...base,
        id: `reachability:subnet-egress-rel:${r.kind}:${r.relatedId}:${r.nodeId}`,
        nodeId: r.relatedId,
      })
    }
  }
  return out
}

function egressAlertMeta(kind: SubnetEgressRiskKind): {
  title: string
  checkId: string
  alsoRelated: boolean
  severity: ArchAlertSeverity
} {
  switch (kind) {
    case 'fake-public':
      return {
        title: 'Fake-public subnet',
        checkId: 'reachability.fake_public_subnet',
        severity: 'high',
        alsoRelated: false,
      }
    case 'fake-public-no-ip':
      return {
        title: 'Public subnet, instance has no public IP',
        checkId: 'reachability.fake_public_no_public_ip',
        severity: 'high',
        alsoRelated: false,
      }
    case 'nat-blackhole':
      return {
        title: 'Private egress NAT blackhole',
        checkId: 'reachability.private_egress_nat_blackhole',
        severity: 'medium',
        alsoRelated: true,
      }
    case 'nat-in-private':
      return {
        title: 'Public NAT not on an IGW route',
        checkId: 'reachability.nat_in_private_subnet',
        severity: 'high',
        alsoRelated: true,
      }
    case 'nat-no-eip':
      return {
        title: 'Public NAT without Elastic IP',
        checkId: 'reachability.nat_no_eip',
        severity: 'high',
        alsoRelated: false,
      }
  }
}

/** Every reachability finding for the current graph, already `source: reachability`. */
export function reachabilityAlerts(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): ArchNodeAlert[] {
  return [
    ...hairpinAlertsFromRisks(detectHairpinRisks(nodes, edges)),
    ...lbPathAlertsFromRisks(detectLbPathRisks(nodes, edges)),
    ...subnetEgressAlertsFromRisks(detectSubnetEgressRisks(nodes, edges)),
    ...naclAlertsFromRisks(detectNaclPathRisks(nodes, edges)),
    ...vpceAlertsFromRisks(detectVpceRisksOnMap(nodes, edges)),
    ...lambdaVpcAlertsFromRisks(detectLambdaVpcRisks(nodes, edges)),
    ...dnsAlertsFromRisks(detectVpcDnsRisksOnMap(nodes, edges)),
  ]
}

export function applyReachabilityAlerts(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): ArchNode[] {
  return mergeNodeAlerts(nodes, reachabilityAlerts(nodes, edges))
}

export type RiskSummaryRow = {
  key: string
  label: string
  count: number
  blockReason: string
}

function tally(
  rows: Map<string, RiskSummaryRow>,
  key: string,
  label: string,
  blockReason: string,
) {
  const hit = rows.get(key)
  if (hit) hit.count += 1
  else rows.set(key, { key, label, count: 1, blockReason })
}

/** One row per risk kind with its count — the banner lists every kind, not the first risk. */
export function summarizeRisks(risks: {
  hairpin: readonly HairpinRisk[]
  lbPath: readonly LbPathRisk[]
  egress: readonly SubnetEgressRisk[]
  nacl?: readonly NaclRisk[]
  vpce?: readonly VpceRisk[]
  lambdaVpc?: readonly LambdaVpcRisk[]
  dns?: readonly DnsRisk[]
}): RiskSummaryRow[] {
  const rows = new Map<string, RiskSummaryRow>()
  for (const r of risks.hairpin) {
    if (!r.confirmedCaller) continue
    tally(rows, 'hairpin-confirmed', 'NLB self-connection', r.blockReason)
  }
  for (const r of risks.lbPath) {
    tally(
      rows,
      r.kind,
      r.kind === 'sg-mismatch'
        ? 'ALB/target SG mismatch'
        : 'Cross-zone empty AZ blackhole',
      r.blockReason,
    )
  }
  for (const r of risks.egress) {
    tally(rows, r.kind, egressAlertMeta(r.kind).title, r.blockReason)
  }
  for (const r of risks.nacl ?? []) {
    tally(rows, 'nacl-ephemeral', 'NACL ephemeral-port trap', r.blockReason)
  }
  for (const r of risks.vpce ?? []) {
    tally(rows, `vpce-${r.kind}`, vpceRiskLabel(r.kind), r.blockReason)
  }
  for (const r of risks.lambdaVpc ?? []) {
    tally(rows, `lambda-vpc-${r.kind}`, lambdaVpcRiskLabel(r.kind), r.blockReason)
  }
  for (const r of risks.dns ?? []) {
    tally(rows, r.kind, dnsRiskLabel(r.kind), r.blockReason)
  }
  return [...rows.values()]
}
