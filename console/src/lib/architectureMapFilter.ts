import {
  isOptionalArchKind,
  type ArchEdge,
  type ArchLayer,
  type ArchNode,
  type OptionalArchKind,
} from './topology.ts'
import { preferDetailedHops } from './architectureMapLayout.ts'

export type ArchMapFilterOptions = {
  layers: Record<ArchLayer, boolean>
  tenantFilter: string
  showStaff: boolean
  findingsOnly: boolean
  showEcsServices: boolean
  showTargetGroups: boolean
  showSubnets: boolean
}

function optionalKindOn(
  kind: OptionalArchKind,
  opts: ArchMapFilterOptions,
): boolean {
  switch (kind) {
    case 'ecs-service':
      return opts.showEcsServices
    case 'target-group':
      return opts.showTargetGroups
    case 'subnet':
      return opts.showSubnets
  }
}

/** Nodes the canvas draws before sibling ×N collapse (layer / tenant / toggle filters). */
export function filterMapNodes(
  nodes: ArchNode[],
  opts: ArchMapFilterOptions,
): ArchNode[] {
  return nodes.filter((n) => {
    // Hubs are collapsed onto roles — IAM sits mid-edge on the canvas
    if (n.kind === 'iam-allows') return false
    if (n.kind === 'vpc') return false
    if (isOptionalArchKind(n.kind) && !optionalKindOn(n.kind, opts)) {
      return false
    }
    if (n.kind === 'iam-user' && !opts.showStaff) return false
    if (opts.findingsOnly && !(n.alerts && n.alerts.length > 0)) return false
    if (opts.tenantFilter !== 'all' && n.kind !== 'users') {
      if (n.tenant && n.tenant !== opts.tenantFilter) return false
      if (!n.tenant) return false
    }
    return opts.layers[n.layer]
  })
}

/** Edges between drawn nodes, with ALB short-circuits dropped when TG / service hops show. */
export function filterMapEdges(
  mindEdges: ArchEdge[],
  filteredNodes: ArchNode[],
): ArchEdge[] {
  const ids = new Set(filteredNodes.map((n) => n.id))
  ids.add('users')
  const scoped = mindEdges.filter((e) => ids.has(e.from) && ids.has(e.to))
  return preferDetailedHops(scoped, filteredNodes)
}
