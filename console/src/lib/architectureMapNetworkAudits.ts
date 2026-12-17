/**
 * Passive network audits for architecture-map nodeAlerts (#930): the Trace
 * Path detectors (NLB self-connection, ALB/target SG, cross-zone, subnet
 * egress) over real topology facts. Checks with no topology data behind them
 * (Lambda VPC egress, VPC DNS flags, gateway-endpoint RTB) are not shipped.
 */
import { reachabilityAlerts } from './architectureMapTracePath'
import type { AccountTopology, ArchEdge, ArchNode, ArchNodeAlert } from './topology'

export function collectNetworkAuditAlerts(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): ArchNodeAlert[] {
  return reachabilityAlerts(nodes, edges)
}

/** Collector shape for `DEFAULT_ALERT_COLLECTORS` (#930). */
export function collectNetworkAuditsFromTopo(
  topo: AccountTopology,
): ArchNodeAlert[] {
  return collectNetworkAuditAlerts(topo.nodes, topo.edges)
}
