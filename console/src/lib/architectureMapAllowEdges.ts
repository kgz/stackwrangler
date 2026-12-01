import type { ArchEdge } from './topology'

/** IAM Allow fan-out (yellow) — not compute→role identity. */
export function isAllowEdge(edge: ArchEdge): boolean {
  return edge.kind === 'allow' || edge.proof.includes('IAM Allow')
}

/**
 * Default map draw: hide Allow spaghetti until a role/target is focused
 * (hover or click) or the caller opts into show-all for screenshots.
 * Identity / traffic / route / attach edges always pass through.
 */
export function filterEdgesForAllowDisplay(
  edges: ArchEdge[],
  opts: {
    showAllAllowEdges: boolean
    /** Selected and/or hovered node ids — Allow edges touching these are drawn. */
    focusIds: ReadonlySet<string>
  },
): ArchEdge[] {
  if (opts.showAllAllowEdges) return edges
  if (opts.focusIds.size === 0) {
    return edges.filter((e) => !isAllowEdge(e))
  }
  return edges.filter((e) => {
    if (!isAllowEdge(e)) return true
    return opts.focusIds.has(e.from) || opts.focusIds.has(e.to)
  })
}
