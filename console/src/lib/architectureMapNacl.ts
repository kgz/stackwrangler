/**
 * Network ACL model for the architecture map (#925). SGs are stateful, NACLs
 * are not: a connection that the forward NACLs admit still dies when the
 * return leg (ephemeral ports 1024-65535) is not allowed on the way back.
 *
 * Pure: DescribeNetworkAcls shapes in, verdicts / alerts out. Rules are read
 * as metadata only — LocalEmu does not enforce NACLs on traffic (see
 * docs/architecture-map-org.md).
 */
import type { NetworkAcl } from '@aws-sdk/client-ec2'
import { cidrContains } from './architectureMapReach'
import type {
  ArchAlertSeverity,
  ArchNaclEntry,
  ArchNode,
  ArchNodeAlert,
  ArchReach,
} from './topology'

export const EPHEMERAL_FROM = 1024
export const EPHEMERAL_TO = 65535

export const NACL_RETURN_EGRESS_REASON =
  'BLOCKED: NACL return leg · ephemeral ports denied on egress'
export const NACL_RETURN_INGRESS_REASON =
  'BLOCKED: NACL return leg · ephemeral ports denied on ingress'
export const NACL_FORWARD_REASON = 'BLOCKED: NACL denies forward traffic'
export const NACL_EPHEMERAL_REASON =
  'BLOCKED: NACL return leg · ephemeral ports denied'

export type NaclVerdict = 'allow' | 'deny' | 'partial' | 'unknown'

function protocolName(raw: string | undefined): string {
  const p = (raw ?? '-1').toLowerCase()
  if (p === '6') return 'tcp'
  if (p === '17') return 'udp'
  if (p === '1') return 'icmp'
  return p
}

/** Subnet → its associated NACL's rules (IPv4 only). Empty when no association was described. */
export function naclReach(
  subnetId: string,
  acls: readonly NetworkAcl[] | undefined,
): ArchReach {
  const acl = acls?.find((a) =>
    (a.Associations ?? []).some((as) => as.SubnetId === subnetId),
  )
  if (!acl?.NetworkAclId) return {}
  const entries: ArchNaclEntry[] = []
  for (const e of acl.Entries ?? []) {
    if (!e.CidrBlock || typeof e.RuleNumber !== 'number') continue
    entries.push({
      ruleNumber: e.RuleNumber,
      egress: e.Egress === true,
      protocol: protocolName(e.Protocol),
      allow: e.RuleAction === 'allow',
      cidr: e.CidrBlock,
      fromPort: typeof e.PortRange?.From === 'number' ? e.PortRange.From : null,
      toPort: typeof e.PortRange?.To === 'number' ? e.PortRange.To : null,
    })
  }
  entries.sort((a, b) => a.ruleNumber - b.ruleNumber)
  return { naclId: acl.NetworkAclId, naclEntries: entries }
}

type Segment = [number, number]

function subtract(segments: Segment[], lo: number, hi: number): Segment[] {
  const out: Segment[] = []
  for (const [a, b] of segments) {
    if (hi < a || lo > b) {
      out.push([a, b])
      continue
    }
    if (a < lo) out.push([a, lo - 1])
    if (b > hi) out.push([hi + 1, b])
  }
  return out
}

function size(segments: readonly Segment[]): number {
  return segments.reduce((n, [a, b]) => n + (b - a + 1), 0)
}

/**
 * First-match NACL evaluation over a port range for one peer address/CIDR.
 * `allow` = every port admitted, `deny` = none, `partial` = some. A rule that
 * only partly overlaps the peer CIDR makes the answer `unknown`.
 */
export function naclPortRange(
  entries: readonly ArchNaclEntry[],
  egress: boolean,
  protocol: 'tcp' | 'udp',
  peerCidr: string,
  lo: number,
  hi: number,
): NaclVerdict {
  let remaining: Segment[] = [[lo, hi]]
  let allowed = 0
  for (const rule of entries) {
    if (rule.egress !== egress) continue
    if (rule.protocol !== '-1' && rule.protocol !== protocol) continue
    const a = rule.protocol === '-1' ? 0 : (rule.fromPort ?? 0)
    const b = rule.protocol === '-1' ? 65535 : (rule.toPort ?? 65535)
    const touches = remaining.some(([x, y]) => !(b < x || a > y))
    if (!touches) continue
    if (!cidrContains(rule.cidr, peerCidr)) {
      if (cidrContains(peerCidr, rule.cidr)) return 'unknown'
      continue
    }
    const before = size(remaining)
    remaining = subtract(remaining, a, b)
    if (rule.allow) allowed += before - size(remaining)
    if (remaining.length === 0) break
  }
  const total = hi - lo + 1
  if (allowed === 0) return 'deny'
  return allowed === total ? 'allow' : 'partial'
}

function ephemeral(
  entries: readonly ArchNaclEntry[],
  egress: boolean,
  protocol: 'tcp' | 'udp',
  peerCidr: string,
): NaclVerdict {
  return naclPortRange(entries, egress, protocol, peerCidr, EPHEMERAL_FROM, EPHEMERAL_TO)
}

export type NaclPathCheck =
  | { status: 'blocked'; reason: string }
  | { status: 'ok'; note: string }

type PathArgs = {
  source: ArchNode | undefined
  dest: ArchNode
  subnetOf: (node: ArchNode) => ArchNode | undefined
  protocol: 'TCP' | 'UDP'
  port: number | null
}

/**
 * Forward and return NACL legs between two instances in different subnets.
 * Null = not evaluated (no rules read, no port, unknown IPs, same subnet —
 * NACLs do not apply inside a subnet).
 */
export function naclPathCheck(args: PathArgs): NaclPathCheck | null {
  const { source, dest, port } = args
  if (!source || source.kind !== 'ec2' || dest.kind !== 'ec2' || port === null) {
    return null
  }
  const srcIp = source.reach?.privateIp
  const dstIp = dest.reach?.privateIp
  const srcSubnet = args.subnetOf(source)
  const dstSubnet = args.subnetOf(dest)
  const srcRules = srcSubnet?.reach?.naclEntries
  const dstRules = dstSubnet?.reach?.naclEntries
  if (!srcIp || !dstIp || !srcSubnet || !dstSubnet || !srcRules || !dstRules) {
    return null
  }
  if (srcSubnet.id === dstSubnet.id) return null

  const proto = args.protocol === 'UDP' ? 'udp' : 'tcp'
  const src = `${srcIp}/32`
  const dst = `${dstIp}/32`

  return naclLegsVerdict({
    out: naclPortRange(srcRules, true, proto, dst, port, port),
    into: naclPortRange(dstRules, false, proto, src, port, port),
    back: ephemeral(dstRules, true, proto, src),
    home: ephemeral(srcRules, false, proto, dst),
  })
}

export type NaclLegs = {
  /** Source egress and destination ingress on the service port. */
  out: NaclVerdict
  into: NaclVerdict
  /** Destination egress and source ingress on the ephemeral range. */
  back: NaclVerdict
  home: NaclVerdict
}

/** Combine the four legs; a definite forward deny holds even when a return leg is unknown. */
export function naclLegsVerdict(legs: NaclLegs): NaclPathCheck | null {
  const { out, into, back, home } = legs
  if (out === 'deny' || into === 'deny') {
    return { status: 'blocked', reason: NACL_FORWARD_REASON }
  }
  if ([out, into, back, home].includes('unknown')) return null
  if (back === 'deny') {
    return { status: 'blocked', reason: NACL_RETURN_EGRESS_REASON }
  }
  if (home === 'deny') {
    return { status: 'blocked', reason: NACL_RETURN_INGRESS_REASON }
  }
  if (back === 'partial' || home === 'partial') {
    return {
      status: 'ok',
      note: `NACL forward allowed · return ephemeral ports only partly allowed (not all of ${EPHEMERAL_FROM}-${EPHEMERAL_TO})`,
    }
  }
  return {
    status: 'ok',
    note: `NACL allows forward and return ephemeral ${EPHEMERAL_FROM}-${EPHEMERAL_TO}`,
  }
}

export type NaclRiskDirection = 'serving' | 'calling'

const DIRECTIONS: NaclRiskDirection[] = ['serving', 'calling']

export type NaclRisk = {
  /** Subnet carrying the NACL. */
  nodeId: string
  /** First compute node mapped into the subnet. */
  relatedId: string
  direction: NaclRiskDirection
  verdict: 'deny' | 'partial'
  peerCidrs: string[]
  blockReason: string
  detail: string
}

/** Return-traffic rules are ephemeral-style ranges (wide), not service ports. */
const RETURN_RULE_MIN_WIDTH = 16384

function isReturnTrafficRule(rule: ArchNaclEntry): boolean {
  if (rule.protocol === '-1') return true
  const lo = rule.fromPort ?? 0
  const hi = rule.toPort ?? 65535
  return (lo <= EPHEMERAL_FROM && hi >= EPHEMERAL_TO) || hi - lo + 1 >= RETURN_RULE_MIN_WIDTH
}

function repPort(rule: ArchNaclEntry): number {
  return rule.fromPort ?? 1
}

/**
 * Passive audit on mapped subnets (ones with compute). A subnet that admits
 * traffic on a service port must also let the answer out on ephemeral ports
 * (serving), and one that calls out must let the answer back in (calling).
 * Allow-all rules and ephemeral-style ranges (≥16384 ports) are return-traffic
 * rules, not service rules, and are skipped.
 */
export function detectNaclRisks(
  nodes: readonly ArchNode[],
  firstComputeIn: (subnet: ArchNode) => ArchNode | undefined,
): NaclRisk[] {
  const risks: NaclRisk[] = []
  for (const subnet of nodes) {
    const entries = subnet.kind === 'subnet' ? subnet.reach?.naclEntries : undefined
    if (!entries) continue
    const related = firstComputeIn(subnet)
    if (!related) continue

    for (const direction of DIRECTIONS) {
      const outbound = direction === 'calling'
      const worst = new Map<string, 'deny' | 'partial'>()
      for (const rule of entries) {
        if (rule.egress !== outbound || !rule.allow) continue
        if (rule.protocol !== 'tcp' && rule.protocol !== '-1') continue
        if (isReturnTrafficRule(rule)) continue
        const port = repPort(rule)
        if (naclPortRange(entries, outbound, 'tcp', rule.cidr, port, port) !== 'allow') {
          continue
        }
        const v = ephemeral(entries, !outbound, 'tcp', rule.cidr)
        if (v !== 'deny' && v !== 'partial') continue
        if (worst.get(rule.cidr) !== 'deny') worst.set(rule.cidr, v)
      }
      if (worst.size === 0) continue
      const verdict = [...worst.values()].includes('deny') ? 'deny' : 'partial'
      const peers = [...worst.keys()].sort()
      const leg =
        direction === 'serving'
          ? `admits inbound service ports from ${peers.join(', ')} but its egress ${verdict === 'deny' ? 'denies' : 'only partly allows'} ephemeral ports ${EPHEMERAL_FROM}-${EPHEMERAL_TO} back`
          : `allows outbound calls to ${peers.join(', ')} but its ingress ${verdict === 'deny' ? 'denies' : 'only partly allows'} ephemeral ports ${EPHEMERAL_FROM}-${EPHEMERAL_TO} for the answers`
      risks.push({
        nodeId: subnet.id,
        relatedId: related.id,
        direction,
        verdict,
        peerCidrs: peers,
        blockReason:
          verdict === 'deny'
            ? NACL_EPHEMERAL_REASON
            : 'NACL return leg · ephemeral ports only partly allowed',
        detail: `NACLs are stateless: subnet ${subnet.label} ${leg}. Connections open (SGs are stateful) then hang or reset with nothing in the app logs.`,
      })
    }
  }
  return risks
}

export function naclAlertsFromRisks(risks: readonly NaclRisk[]): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  const source: ArchNodeAlert['source'] = 'reachability'
  for (const r of risks) {
    const severity: ArchAlertSeverity = r.verdict === 'deny' ? 'high' : 'medium'
    const base = {
      source,
      severity,
      title:
        r.verdict === 'deny'
          ? 'NACL blocks ephemeral return ports'
          : 'NACL only partly allows ephemeral return ports',
      detail: r.detail,
      checkId: 'reachability.nacl_ephemeral_return',
    }
    out.push({
      ...base,
      id: `reachability:nacl:${r.direction}:${r.nodeId}`,
      nodeId: r.nodeId,
    })
    out.push({
      ...base,
      id: `reachability:nacl-rel:${r.direction}:${r.relatedId}:${r.nodeId}`,
      nodeId: r.relatedId,
    })
  }
  return out
}
