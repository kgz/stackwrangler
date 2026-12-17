/**
 * Pure mappers from Describe* output to the network facts the architecture
 * map reasons about. No AWS client imports so checks can run under node.
 */
import type {
  Instance,
  IpPermission,
  NatGateway,
  Route,
  RouteTable,
  SecurityGroup,
  Subnet,
} from '@aws-sdk/client-ec2'
import type {
  LoadBalancer,
  TargetGroup,
} from '@aws-sdk/client-elastic-load-balancing-v2'
import type { ArchNode, ArchReach, ArchSgRule } from './topology'

type TagList = Array<{ Key?: string; Value?: string }> | undefined

export const CROSS_ZONE_ATTR = 'load_balancing.cross_zone.enabled'
export const PRESERVE_CLIENT_IP_ATTR = 'preserve_client_ip.enabled'

export function labFromTags(
  tags: TagList,
): Array<{ label: string; value: string }> {
  const lab = tags?.find((t) => t.Key === 'Lab')?.Value
  return lab ? [{ label: 'Lab', value: lab }] : []
}

/** Name / Tier / role tag claims a public subnet (#924). */
export function subnetNamedPublic(label: string, tags: TagList): boolean {
  if (label.toLowerCase().includes('public')) return true
  for (const t of tags ?? []) {
    const key = (t.Key ?? '').toLowerCase()
    const val = (t.Value ?? '').toLowerCase()
    if (
      (key === 'tier' || key === 'awsbox:subnet-role' || key === 'subnet-role') &&
      val === 'public'
    ) {
      return true
    }
  }
  return false
}

/** Target of a route, or null for a blackhole / local / empty route. */
export function routeTarget(route: Route): string | null {
  if (route.State === 'blackhole') return null
  const gateway = route.GatewayId === 'local' ? undefined : route.GatewayId
  return (
    gateway ??
    route.NatGatewayId ??
    route.TransitGatewayId ??
    route.VpcPeeringConnectionId ??
    route.NetworkInterfaceId ??
    route.InstanceId ??
    route.EgressOnlyInternetGatewayId ??
    route.CarrierGatewayId ??
    route.LocalGatewayId ??
    route.CoreNetworkArn ??
    null
  )
}

/** Route table of a subnet: explicit association, else the VPC main table. */
export function subnetRouteTable(
  subnetId: string,
  vpcId: string | undefined,
  routeTables: readonly RouteTable[],
): RouteTable | undefined {
  const explicit = routeTables.find((r) =>
    (r.Associations ?? []).some((a) => a.SubnetId === subnetId),
  )
  if (explicit || !vpcId) return explicit
  return routeTables.find(
    (r) =>
      r.VpcId === vpcId && (r.Associations ?? []).some((a) => a.Main === true),
  )
}

/**
 * 0.0.0.0/0 target for a subnet via its explicit RTB association, else the
 * VPC main table. `none` when there is no route or it is a blackhole;
 * `unknown` when no route table was described for the subnet's VPC at all
 * (real AWS always has a main table), so nothing can be concluded.
 */
export function subnetDefaultRouteTarget(
  subnetId: string,
  vpcId: string | undefined,
  routeTables: readonly RouteTable[],
): string {
  const rtb = subnetRouteTable(subnetId, vpcId, routeTables)
  if (!rtb) return 'unknown'
  const def = (rtb.Routes ?? []).find(
    (route) => route.DestinationCidrBlock === '0.0.0.0/0',
  )
  if (!def) return 'none'
  return routeTarget(def) ?? 'none'
}

export type DefaultRouteKind = 'igw' | 'nat' | 'other' | 'none' | 'unknown'

export function classifyDefaultRoute(target: string): DefaultRouteKind {
  const t = target.trim().toLowerCase()
  if (!t || t === 'unknown' || t === '—') return 'unknown'
  if (t === 'none') return 'none'
  if (t === 'igw' || t.startsWith('igw-')) return 'igw'
  if (t === 'nat' || t.startsWith('nat-')) return 'nat'
  return 'other'
}

export function metaValue(
  node: ArchNode | undefined,
  label: string,
): string | null {
  if (!node) return null
  const row = node.meta.find((m) => m.label === label)
  return row?.value ?? null
}

/** Egress kind of a subnet / compute node from its `Default route` row. */
export function defaultRouteKind(node: ArchNode | undefined): DefaultRouteKind {
  return classifyDefaultRoute(metaValue(node, 'Default route') ?? 'unknown')
}

function portOrNull(n: number | undefined): number | null {
  return typeof n === 'number' ? n : null
}

function ruleFromPermission(p: IpPermission): ArchSgRule {
  return {
    protocol: (p.IpProtocol ?? '-1').toLowerCase(),
    fromPort: portOrNull(p.FromPort),
    toPort: portOrNull(p.ToPort),
    cidrs: (p.IpRanges ?? [])
      .map((r) => r.CidrIp)
      .filter((c): c is string => Boolean(c)),
    groups: (p.UserIdGroupPairs ?? [])
      .map((g) => g.GroupId)
      .filter((g): g is string => Boolean(g)),
    prefixLists: (p.PrefixListIds ?? [])
      .map((l) => l.PrefixListId)
      .filter((l): l is string => Boolean(l)),
  }
}

/** Ingress rules for the given groups; null when any group was not described. */
export function sgIngressRules(
  groupIds: readonly string[],
  groups: readonly SecurityGroup[],
): ArchSgRule[] | null {
  const rules: ArchSgRule[] = []
  for (const id of groupIds) {
    const sg = groups.find((g) => g.GroupId === id)
    if (!sg) return null
    for (const p of sg.IpPermissions ?? []) rules.push(ruleFromPermission(p))
  }
  return rules
}

function parseV4(cidr: string): { base: number; bits: number } | null {
  const [ip, len] = cidr.split('/')
  const parts = (ip ?? '').split('.').map((p) => Number.parseInt(p, 10))
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return null
  }
  const bits = len === undefined ? 32 : Number.parseInt(len, 10)
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return null
  const [a = 0, b = 0, c = 0, d = 0] = parts
  const base = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0
  return { base, bits }
}

/** True when `outer` fully contains `inner` (IPv4 only). */
export function cidrContains(outer: string, inner: string): boolean {
  const o = parseV4(outer)
  const i = parseV4(inner)
  if (!o || !i || o.bits > i.bits) return false
  if (o.bits === 0) return true
  const mask = (0xffffffff << (32 - o.bits)) >>> 0
  return ((o.base & mask) >>> 0) === ((i.base & mask) >>> 0)
}

export type SgVerdict = 'yes' | 'no' | 'unknown'

export type SgSource = {
  groupIds: readonly string[]
  /**
   * CIDRs the traffic can originate from (/32 for an instance, subnet CIDRs
   * for an LB). `null` when unknown: a partial CIDR rule is then undecidable.
   */
  cidrs: readonly string[] | null
  /** Public Internet: only a rule covering 0.0.0.0/0 is a definite yes. */
  internet?: boolean
}

/** SG / address facts of an EC2 node as a traffic source (the only compute with both). */
export function ec2Source(node: ArchNode | undefined): SgSource | null {
  if (!node || node.kind !== 'ec2' || !node.reach) return null
  const ip = node.reach.privateIp
  return {
    groupIds: node.reach.securityGroupIds ?? [],
    cidrs: ip ? [`${ip}/32`] : null,
  }
}

function ruleCoversPort(
  rule: ArchSgRule,
  protocol: 'tcp' | 'udp',
  port: number,
): boolean {
  if (rule.protocol === '-1') return true
  if (rule.protocol !== protocol) return false
  if (rule.fromPort === null || rule.toPort === null) return true
  return port >= rule.fromPort && port <= rule.toPort
}

/**
 * Does the destination's ingress admit this source on protocol/port?
 * `unknown` when a prefix list or a partial Internet CIDR makes it undecidable.
 */
export function sgAdmits(
  rules: readonly ArchSgRule[],
  source: SgSource,
  protocol: 'tcp' | 'udp',
  port: number,
): SgVerdict {
  let undecidable = false
  for (const rule of rules) {
    if (!ruleCoversPort(rule, protocol, port)) continue
    if (rule.groups.some((g) => source.groupIds.includes(g))) return 'yes'
    if (rule.cidrs.includes('0.0.0.0/0')) return 'yes'
    const known = source.internet ? null : source.cidrs
    if (known && rule.cidrs.some((c) => known.some((s) => cidrContains(c, s)))) {
      return 'yes'
    }
    if (rule.prefixLists.length > 0) undecidable = true
    if (!known && rule.cidrs.length > 0) undecidable = true
  }
  return undecidable ? 'unknown' : 'no'
}

/** Effective LB-level cross-zone: ALB is always on, NLB defaults off. */
export function lbCrossZoneEffective(
  type: LoadBalancer['Type'] | undefined,
  attrs: Record<string, string> | undefined,
): boolean | undefined {
  if (type === 'application') return true
  if (!attrs) return undefined
  return attrs[CROSS_ZONE_ATTR] === 'true'
}

/**
 * AWS default (instance targets preserve the client IP, ip targets do not)
 * applies only when the attributes were actually read; an unread target group
 * is unknown, not defaulted.
 */
export function preserveClientIpEffective(
  tg: Pick<TargetGroup, 'TargetType' | 'Protocol'>,
  attrs: Record<string, string> | undefined,
): boolean | undefined {
  if (tg.Protocol === 'UDP' || tg.Protocol === 'TCP_UDP') return true
  if (!attrs) return undefined
  const raw = attrs[PRESERVE_CLIENT_IP_ATTR]
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (tg.TargetType === 'instance') return true
  if (tg.TargetType === 'ip') return false
  return undefined
}

export function ec2Reach(
  inst: Instance,
  groups: readonly SecurityGroup[],
): ArchReach {
  const ids = (inst.SecurityGroups ?? [])
    .map((g) => g.GroupId)
    .filter((g): g is string => Boolean(g))
  const rules = ids.length > 0 ? sgIngressRules(ids, groups) : null
  return {
    ...(ids.length > 0 ? { securityGroupIds: ids } : {}),
    ...(rules ? { sgIngress: rules } : {}),
    ...(inst.PrivateIpAddress ? { privateIp: inst.PrivateIpAddress } : {}),
  }
}

function lbTypeOf(lb: LoadBalancer): ArchReach['lbType'] {
  if (lb.Type === 'network' || lb.Type === 'gateway') return lb.Type
  return 'application'
}

export function lbReach(
  lb: LoadBalancer,
  attrs: Record<string, string> | undefined,
  groups: readonly SecurityGroup[],
  subnets: readonly Subnet[],
): ArchReach {
  const ids = lb.SecurityGroups ?? []
  const rules = ids.length > 0 ? sgIngressRules(ids, groups) : null
  const zones = (lb.AvailabilityZones ?? [])
    .map((z) => z.ZoneName)
    .filter((z): z is string => Boolean(z))
  const cidrs = (lb.AvailabilityZones ?? [])
    .map((z) => subnets.find((s) => s.SubnetId === z.SubnetId)?.CidrBlock)
    .filter((c): c is string => Boolean(c))
  const crossZone = lbCrossZoneEffective(lb.Type, attrs)
  return {
    lbType: lbTypeOf(lb),
    ...(lb.Scheme === 'internal' || lb.Scheme === 'internet-facing'
      ? { lbScheme: lb.Scheme }
      : {}),
    ...(ids.length > 0 ? { securityGroupIds: [...ids] } : {}),
    ...(rules ? { sgIngress: rules } : {}),
    ...(zones.length > 0 ? { lbZones: zones } : {}),
    ...(cidrs.length > 0 ? { lbSubnetCidrs: cidrs } : {}),
    ...(crossZone === undefined ? {} : { lbCrossZone: crossZone }),
  }
}

export function tgReach(
  tg: TargetGroup,
  attrs: Record<string, string> | undefined,
  states: Record<string, string> | undefined,
): ArchReach {
  const preserve = preserveClientIpEffective(tg, attrs)
  const cz = attrs?.[CROSS_ZONE_ATTR]
  return {
    ...(tg.TargetType ? { targetType: tg.TargetType } : {}),
    ...(tg.Protocol ? { tgProtocol: tg.Protocol } : {}),
    ...(typeof tg.Port === 'number' ? { trafficPort: tg.Port } : {}),
    ...(tg.HealthCheckPort ? { healthCheckPort: tg.HealthCheckPort } : {}),
    ...(preserve === undefined ? {} : { preserveClientIp: preserve }),
    ...(cz ? { tgCrossZone: cz } : {}),
    ...(states ? { targetStates: states } : {}),
  }
}

export function natReach(nat: NatGateway): ArchReach {
  // Pending / failed gateways have no usable connectivity facts to judge.
  if (nat.State && nat.State !== 'available') return {}
  const addrs = nat.NatGatewayAddresses ?? []
  return {
    natConnectivity: nat.ConnectivityType === 'private' ? 'private' : 'public',
    natHasEip: addrs.some((a) => Boolean(a.AllocationId) || Boolean(a.PublicIp)),
  }
}
