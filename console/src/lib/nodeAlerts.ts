import { collectNetworkAuditsFromTopo } from './architectureMapNetworkAudits'
import type {
  AccountTopology,
  ArchAlertSeverity,
  ArchAlertSource,
  ArchNode,
  ArchNodeAlert,
  TopologyGap,
} from './topology'
import { PROWLER_FINDINGS_FIXTURE } from './prowlerFindingsFixture'

export type { ArchNodeAlert, ArchAlertSeverity, ArchAlertSource }

export type AlertCollector = {
  source: ArchAlertSource
  collect: (topo: AccountTopology) => ArchNodeAlert[]
}

function severityRank(s: ArchAlertSeverity): number {
  switch (s) {
    case 'critical':
      return 5
    case 'high':
      return 4
    case 'medium':
      return 3
    case 'low':
      return 2
    case 'info':
      return 1
  }
}

export function worstSeverity(
  alerts: ArchNodeAlert[],
): ArchAlertSeverity | undefined {
  if (alerts.length === 0) return undefined
  let worst: ArchAlertSeverity = 'info'
  for (const a of alerts) {
    if (severityRank(a.severity) > severityRank(worst)) worst = a.severity
  }
  return worst
}

function parseSeverity(raw: string): ArchAlertSeverity {
  const s = raw.toLowerCase()
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'low') return s
  return 'info'
}

function matchNode(
  nodes: ArchNode[],
  resourceName: string,
): ArchNode | undefined {
  const want = resourceName.toLowerCase()
  return nodes.find((n) => {
    if (n.kind === 'users' || n.kind === 'vpc' || n.kind === 'iam-allows') {
      return false
    }
    if (n.label.toLowerCase() === want) return true
    if (n.label.toLowerCase().includes(want)) return true
    if (n.arn?.toLowerCase().includes(want)) return true
    if (n.id.toLowerCase().includes(want)) return true
    return false
  })
}

function gapToAlert(gap: TopologyGap, nodeId: string): ArchNodeAlert {
  return {
    id: `gap:${gap.id}`,
    source: 'gap',
    severity: 'medium',
    title: gap.label,
    detail: gap.detail,
    checkId: gap.id,
    nodeId,
  }
}

function guessNodeIdForGap(gap: TopologyGap, nodes: ArchNode[]): string | null {
  const hay = `${gap.id} ${gap.label} ${gap.detail}`.toLowerCase()
  for (const n of nodes) {
    if (n.kind === 'users' || n.kind === 'vpc' || n.kind === 'iam-allows') continue
    const needles = [n.id, n.label, n.arn].filter(Boolean)
    for (const needle of needles) {
      if (needle && hay.includes(needle.toLowerCase())) return n.id
    }
  }
  for (const n of nodes) {
    if (n.kind === 'sqs' && hay.includes('queue')) return n.id
    if (n.kind === 'iam-role' && (hay.includes('role') || hay.includes('iam'))) {
      return n.id
    }
  }
  return null
}

/** Topology-parsed Action:* — hub Wildcard meta or Allow * / *:* proof lines. */
function hubHasActionStar(hub: ArchNode | undefined): boolean {
  if (!hub) return false
  for (const row of hub.meta) {
    if (row.label === 'Wildcard' && row.value.includes('Action:*')) return true
    // Proof lines from parsePolicyDocument: "<label>: Allow * on …" / "Allow *:* on …"
    if (/Allow\s+(\*|:\*)(\s|,|$)/.test(row.value)) return true
  }
  return false
}

/** Live IAM posture from topology (wide Allow fan-out + Action:*). */
const iamCollector: AlertCollector = {
  source: 'iam',
  collect(topo) {
    const out: ArchNodeAlert[] = []
    for (const n of topo.nodes) {
      if (n.kind !== 'iam-role') continue
      const hub = topo.nodes.find(
        (h) => h.kind === 'iam-allows' && h.roleId === n.id,
      )
      const count = hub?.allowBreakdown?.length ?? 0
      if (count >= 3) {
        out.push({
          id: `iam:wide-allow:${n.id}`,
          source: 'iam',
          severity: count >= 5 ? 'high' : 'medium',
          title: 'Wide identity Allow fan-out',
          detail: `${n.label} opens ${count} identity Allows — review before shipping (CTO board risk).`,
          checkId: 'iam.wide_allow_fanout',
          nodeId: n.id,
        })
      }
      if (hubHasActionStar(hub)) {
        out.push({
          id: `iam:star-policy:${n.id}`,
          source: 'iam',
          severity: 'critical',
          title: 'Workload role with Action:*',
          detail:
            'Parsed identity policy includes Action:* (or *:*). Same class of mistake as a prod task-role copy-paste.',
          checkId: 'iam.action_star',
          nodeId: n.id,
        })
      }
    }
    return out
  },
}

/**
 * Synthetic Prowler-shaped findings for demos. Not a scan of this account, so
 * it is off unless `VITE_ARCH_MAP_PROWLER_SAMPLE=1` and every finding is
 * labelled as sample data. Swap for live Prowler JSON ingest later.
 */
export const prowlerSampleCollector: AlertCollector = {
  source: 'prowler',
  collect(topo) {
    const out: ArchNodeAlert[] = []
    for (const f of PROWLER_FINDINGS_FIXTURE) {
      if (f.Status !== 'FAIL') continue
      const node = matchNode(topo.nodes, f.ResourceName)
      if (!node) continue
      out.push({
        id: `prowler-sample:${f.CheckID}:${node.id}`,
        source: 'prowler',
        severity: parseSeverity(f.Severity),
        title: `Sample · ${f.CheckID.replace(/_/g, ' ')}`,
        detail: `Sample data, not a live scan. ${f.StatusExtended}`,
        checkId: f.CheckID,
        nodeId: node.id,
      })
    }
    return out
  },
}

/** Placeholder — Parliament JSON ingest later. */
const parliamentCollector: AlertCollector = {
  source: 'parliament',
  collect() {
    return []
  },
}

const gapCollector: AlertCollector = {
  source: 'gap',
  collect(topo) {
    const out: ArchNodeAlert[] = []
    for (const gap of topo.gaps) {
      const nodeId = guessNodeIdForGap(gap, topo.nodes)
      if (!nodeId) continue
      out.push(gapToAlert(gap, nodeId))
    }
    return out
  },
}

/** Passive network audits (NLB self-connection / SG / cross-zone / subnet egress) · #930 */
const reachabilityCollector: AlertCollector = {
  source: 'reachability',
  collect: collectNetworkAuditsFromTopo,
}

export const DEFAULT_ALERT_COLLECTORS: AlertCollector[] = [
  iamCollector,
  gapCollector,
  parliamentCollector,
  reachabilityCollector,
]

export function defaultAlertCollectors(opts: {
  prowlerSample: boolean
}): AlertCollector[] {
  return opts.prowlerSample
    ? [...DEFAULT_ALERT_COLLECTORS, prowlerSampleCollector]
    : DEFAULT_ALERT_COLLECTORS
}

export function attachNodeAlerts(
  topo: AccountTopology,
  collectors: AlertCollector[] = DEFAULT_ALERT_COLLECTORS,
): AccountTopology {
  const byNode = new Map<string, ArchNodeAlert[]>()
  for (const c of collectors) {
    for (const alert of c.collect(topo)) {
      const list = byNode.get(alert.nodeId) ?? []
      list.push(alert)
      byNode.set(alert.nodeId, list)
    }
  }
  const nodes = topo.nodes.map((n) => {
    const alerts = byNode.get(n.id)
    if (!alerts || alerts.length === 0) return n
    return { ...n, alerts }
  })
  return { ...topo, nodes }
}

export function countAlerts(nodes: ArchNode[]): number {
  let n = 0
  for (const node of nodes) n += node.alerts?.length ?? 0
  return n
}

/** Pure assert helper for smokes / local checks (no DOM). */
export function summarizeAlerts(
  topo: AccountTopology,
  collectors: AlertCollector[] = DEFAULT_ALERT_COLLECTORS,
): {
  total: number
  bySource: Record<string, number>
  nodeIds: string[]
} {
  const withAlerts = attachNodeAlerts(topo, collectors)
  const bySource: Record<string, number> = {}
  const nodeIds: string[] = []
  let total = 0
  for (const n of withAlerts.nodes) {
    const alerts = n.alerts ?? []
    if (alerts.length === 0) continue
    nodeIds.push(n.id)
    for (const a of alerts) {
      total += 1
      bySource[a.source] = (bySource[a.source] ?? 0) + 1
    }
  }
  return { total, bySource, nodeIds }
}
