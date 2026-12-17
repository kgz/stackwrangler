import type { ArchEdge } from './topology'

/** IAM Allow fan-out (yellow) — not compute→role identity. */
export function isAllowEdge(edge: ArchEdge): boolean {
  return edge.kind === 'allow' || edge.proof.includes('IAM Allow')
}

/**
 * Allow (yellow) edges always stay in the draw list — idle opacity is CSS.
 * `showAllAllowEdges` / `focusIds` are kept for callers that emphasize lines
 * (full opacity on hover/click or the Show-all toggle).
 */
export function filterEdgesForAllowDisplay(
  edges: ArchEdge[],
  _opts: {
    showAllAllowEdges: boolean
    /** Selected and/or hovered node ids — Allow edges touching these go full opacity. */
    focusIds: ReadonlySet<string>
  },
): ArchEdge[] {
  return edges
}

/** True when an Allow edge should be fully emphasized (not idle 80% opacity). */
export function isAllowEdgeEmphasized(
  edge: ArchEdge,
  opts: {
    showAllAllowEdges: boolean
    focusIds: ReadonlySet<string>
  },
): boolean {
  if (!isAllowEdge(edge)) return false
  if (opts.showAllAllowEdges) return true
  return opts.focusIds.has(edge.from) || opts.focusIds.has(edge.to)
}
