/**
 * Passive static network-audit pack for architecture-map nodeAlerts (#930).
 * Reuses Trace Path detectors (hairpin / SG / cross-zone) — no hop-walk duplicate.
 * Meta-driven stubs cover child tickets (#926/#927/#929) until topology depth lands.
 */
import {
  crossZoneBlackholeFixture,
  detectHairpinRisks,
  detectLbPathRisks,
  detectSubnetEgressRisks,
  hairpinAlertsFromRisks,
  hairpinLabFixture,
  lbPathAlertsFromRisks,
  mergeNodeAlerts,
  sgMismatchFixture,
  subnetEgressAlertsFromRisks,
} from './architectureMapTracePath'
import type {
  AccountTopology,
  ArchEdge,
  ArchNode,
  ArchNodeAlert,
} from './topology'

function metaValue(node: ArchNode, label: string): string | null {
  const row = node.meta.find((m) => m.label === label)
  return row?.value ?? null
}

function labValue(node: ArchNode): string | null {
  return metaValue(node, 'Lab')
}

/**
 * Lab-tag stubs for deeper checks (MVP). Real topology-driven depth stays on
 * #924 / #926 / #927 / #929 — do not invent hop logic here.
 */
export function metaDrivenNetworkAuditAlerts(
  nodes: readonly ArchNode[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const n of nodes) {
    const lab = (labValue(n) ?? '').toLowerCase()
    if (!lab) continue

    if (
      n.kind === 'lambda' &&
      (lab === 'lambda-vpc-blackhole' || lab.includes('lambda-vpc-blackhole'))
    ) {
      out.push({
        id: `reachability:lambda-vpc-blackhole:${n.id}`,
        source: 'reachability',
        severity: 'high',
        title: 'Lambda VPC egress blackhole',
        detail:
          'Lab: VPC-attached Lambda without NAT / interface endpoints — invoke hangs on AWS API calls. Depth: #927.',
        checkId: 'reachability.lambda_vpc_blackhole',
        nodeId: n.id,
      })
    }

    if (
      n.kind === 'vpc' &&
      (lab === 'vpc-dns-disabled' ||
        lab === 'vpc-dns-flags' ||
        lab.includes('vpc-dns'))
    ) {
      out.push({
        id: `reachability:vpc-dns-flags:${n.id}`,
        source: 'reachability',
        severity: 'medium',
        title: 'VPC DNS flags off',
        detail:
          'Lab: enableDnsSupport / enableDnsHostnames disabled — private hostname resolution fails. Depth: #929.',
        checkId: 'reachability.vpc_dns_flags',
        nodeId: n.id,
      })
    }

    if (
      (n.kind === 'subnet' || n.kind === 'vpc') &&
      (lab === 'gateway-endpoint-rtb' ||
        lab === 'vpce-gateway-rtb' ||
        lab.includes('gateway-endpoint'))
    ) {
      out.push({
        id: `reachability:gateway-endpoint-rtb:${n.id}`,
        source: 'reachability',
        severity: 'medium',
        title: 'Gateway endpoint RTB missing',
        detail:
          'Lab: S3/DynamoDB gateway endpoint not associated to this route table — prefix-list route absent. Depth: #926.',
        checkId: 'reachability.gateway_endpoint_rtb',
        nodeId: n.id,
      })
    }

    if (
      n.kind === 'subnet' &&
      (lab === 'fake-public' ||
        lab === 'fake-public-subnet' ||
        lab.includes('fake-public'))
    ) {
      out.push({
        id: `reachability:fake-public:${n.id}`,
        source: 'reachability',
        severity: 'high',
        title: 'Fake-public subnet',
        detail:
          'Lab: named/tagged public without IGW default route and/or public IP — classic silent timeout. Depth: #924.',
        checkId: 'reachability.fake_public_subnet',
        nodeId: n.id,
      })
    }
  }
  return out
}

/** All always-on network audit findings for the current graph. */
export function collectNetworkAuditAlerts(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): ArchNodeAlert[] {
  const raw = [
    ...hairpinAlertsFromRisks(detectHairpinRisks(nodes, edges)),
    ...lbPathAlertsFromRisks(detectLbPathRisks(nodes, edges)),
    ...subnetEgressAlertsFromRisks(detectSubnetEgressRisks(nodes, edges)),
    ...metaDrivenNetworkAuditAlerts(nodes),
  ]
  // Pack drawer / Findings only treat these as `reachability` (not gap).
  return raw.map((a) =>
    a.source === 'reachability' ? a : { ...a, source: 'reachability' },
  )
}

/** Collector shape for `DEFAULT_ALERT_COLLECTORS` (#930). */
export function collectNetworkAuditsFromTopo(
  topo: AccountTopology,
): ArchNodeAlert[] {
  return collectNetworkAuditAlerts(topo.nodes, topo.edges)
}

/** Merge pack findings onto nodes (dedupe by checkId). */
export function applyNetworkAuditAlerts(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): ArchNode[] {
  return mergeNodeAlerts(nodes, collectNetworkAuditAlerts(nodes, edges))
}

/**
 * Mega-org / lab pack: ≥2 distinct badge types from Trace Path seeds
 * (hairpin + SG mismatch) plus optional meta stubs.
 */
export function networkAuditLabPackFixture(): {
  nodes: ArchNode[]
  edges: ArchEdge[]
  badgeTypes: string[]
} {
  const hairpin = hairpinLabFixture()
  const sg = sgMismatchFixture()
  const cz = crossZoneBlackholeFixture()

  const stubNodes: ArchNode[] = [
    {
      id: 'lambda:lab-vpc-blackhole',
      kind: 'lambda',
      layer: 'compute',
      label: 'lab-vpc-blackhole',
      band: 'app',
      meta: [
        { label: 'Type', value: 'Lambda function' },
        { label: 'Lab', value: 'lambda-vpc-blackhole' },
      ],
    },
    {
      id: 'vpc:vpc-dns-lab',
      kind: 'vpc',
      layer: 'networking',
      label: 'vpc-dns-lab',
      vpcId: 'vpc-dns-lab',
      meta: [
        { label: 'Type', value: 'VPC' },
        { label: 'Lab', value: 'vpc-dns-disabled' },
      ],
    },
    {
      id: 'subnet:subnet-fake-public',
      kind: 'subnet',
      layer: 'networking',
      label: 'fake-public-lab',
      band: 'public',
      meta: [
        { label: 'Type', value: 'Subnet' },
        { label: 'Lab', value: 'fake-public-subnet' },
        { label: 'Map public IP', value: 'no' },
      ],
    },
  ]

  const nodes = [
    ...hairpin.nodes,
    ...sg.nodes,
    ...cz.nodes,
    ...stubNodes,
  ]
  const edges = [...hairpin.edges, ...sg.edges, ...cz.edges]
  const alerts = collectNetworkAuditAlerts(nodes, edges)
  const badgeTypes = [
    ...new Set(
      alerts
        .filter((a) => a.source === 'reachability' && Boolean(a.checkId))
        .map((a) => a.checkId ?? ''),
    ),
  ]
    .filter((id) => id.length > 0)
    .sort()

  return { nodes, edges, badgeTypes }
}
