/**
 * Fan ribbon highlight matrix (#950) — pure, unit-tested.
 *
 * Idle: shared trunk/bus once + per-edge tip/spur at 80%.
 * Hub focus (fan-out source / fan-in target): trunk/bus + all tips/spurs active.
 * Leaf focus: light shared trunk/bus + that one tip (whole path). Not tip-only.
 */

export type FanMode = 'out' | 'in'

export type FanEdgeHighlight = {
  edgeId: string
  /** Shared trunk/bus should use this when drawing the group once. */
  hubActive: boolean
  /**
   * `run` = full private polyline (leaf focus).
   * `stub` = tip/spur only (idle or hub focus).
   */
  leaf: 'run' | 'stub'
  leafActive: boolean
}

/**
 * @param mode fan-out (hub=from) or fan-in (hub=to)
 * @param hubId shared node id for this fan group
 * @param edgeId this member edge
 * @param edgeActive precomputed emphasis for this edge (focus touches from/to)
 * @param focusIds selected + hovered node ids
 */
export function planFanEdgeHighlight(
  mode: FanMode,
  hubId: string,
  edgeId: string,
  edgeActive: boolean,
  focusIds: ReadonlySet<string>,
): FanEdgeHighlight {
  const hubFocused = focusIds.has(hubId)
  // Leaf focus still lights the shared rail — otherwise hover only paints the tip.
  if (edgeActive && !hubFocused) {
    return {
      edgeId,
      hubActive: true,
      leaf: 'stub',
      leafActive: true,
    }
  }
  return {
    edgeId,
    hubActive: hubFocused,
    leaf: 'stub',
    leafActive: edgeActive,
  }
}

/** Structural summary for a whole fan group under a focus set. */
export function summarizeFanHighlights(
  mode: FanMode,
  hubId: string,
  edges: ReadonlyArray<{ id: string; active: boolean }>,
  focusIds: ReadonlySet<string>,
): {
  hubActive: boolean
  runs: string[]
  stubs: Array<{ id: string; active: boolean }>
} {
  const plans = edges.map((e) =>
    planFanEdgeHighlight(mode, hubId, e.id, e.active, focusIds),
  )
  return {
    hubActive: plans.some((p) => p.hubActive),
    runs: plans.filter((p) => p.leaf === 'run').map((p) => p.edgeId),
    stubs: plans
      .filter((p) => p.leaf === 'stub')
      .map((p) => ({ id: p.edgeId, active: p.leafActive })),
  }
}
