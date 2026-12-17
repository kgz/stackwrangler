/**
 * Fan ribbon highlight matrix (#950) — pure, unit-tested.
 *
 * Idle: shared trunk/bus once + per-edge tip/spur at 80%.
 * Hub focus (fan-out source / fan-in target): trunk/bus + all tips/spurs active.
 * Leaf focus: light shared trunk/bus + that one tip (whole path). Not tip-only.
 */

export type FanEdgeHighlight = {
  edgeId: string
  /** Shared trunk/bus should use this when drawing the group once. */
  hubActive: boolean
  /** Tip/spur emphasis (idle, hub focus or leaf focus). */
  leafActive: boolean
}

/**
 * @param hubId shared node id for this fan group
 * @param edgeId this member edge
 * @param edgeActive precomputed emphasis for this edge (focus touches from/to)
 * @param focusIds selected + hovered node ids
 */
export function planFanEdgeHighlight(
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
      leafActive: true,
    }
  }
  return {
    edgeId,
    hubActive: hubFocused,
    leafActive: edgeActive,
  }
}

/** Structural summary for a whole fan group under a focus set. */
export function summarizeFanHighlights(
  hubId: string,
  edges: ReadonlyArray<{ id: string; active: boolean }>,
  focusIds: ReadonlySet<string>,
): {
  hubActive: boolean
  stubs: Array<{ id: string; active: boolean }>
} {
  const plans = edges.map((e) =>
    planFanEdgeHighlight(hubId, e.id, e.active, focusIds),
  )
  return {
    hubActive: plans.some((p) => p.hubActive),
    stubs: plans.map((p) => ({ id: p.edgeId, active: p.leafActive })),
  }
}
