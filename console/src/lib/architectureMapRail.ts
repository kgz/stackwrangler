/**
 * Vertical-rail fan geometry helpers (#950).
 * Pure — dead overhang + hover coverage are locked in fan-check.
 */

export type Pt = { x: number; y: number }

/** Inclusive Y span for a rail that only covers real junctions (no dead tail). */
export function railYSpan(junctionYs: readonly number[]): {
  y0: number
  y1: number
} {
  if (junctionYs.length === 0) return { y0: 0, y1: 0 }
  let y0 = junctionYs[0]!
  let y1 = junctionYs[0]!
  for (const y of junctionYs) {
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return { y0, y1 }
}

/**
 * Fan-out members that will actually draw on this rail.
 * Edges whose target has a fan-in plan are drawn as fan-in instead — their
 * tip Y must NOT extend this rail (that was the dead overhang past the last T).
 */
export function fanOutRailTipYs(
  members: ReadonlyArray<{ toId: string; toStubY: number }>,
  fanInTargetIds: ReadonlySet<string>,
): number[] {
  return members
    .filter((m) => !fanInTargetIds.has(m.toId))
    .map((m) => m.toStubY)
}

/**
 * Which bits of a rail fan light under focus.
 * Whole path = rail + the tip(s) that touch the focused node — not tip-only,
 * and not every unrelated tip on the same rail.
 */
export function railFanHighlight(opts: {
  hubId: string
  focusIds: ReadonlySet<string>
  /** tip end node id per edge */
  tips: ReadonlyArray<{ edgeId: string; leafId: string }>
}): {
  /** Hub selected/hovered — light the full shared rail. */
  hubFocused: boolean
  /**
   * Any focus on this fan. Prefer `hubFocused` for the full trunk;
   * leaf focus should light only tip→hub (see leafRailRunYs), not every T.
   */
  railActive: boolean
  activeTipEdgeIds: string[]
} {
  const hubFocused = opts.focusIds.has(opts.hubId)
  const activeTipEdgeIds: string[] = []
  for (const t of opts.tips) {
    if (hubFocused || opts.focusIds.has(t.leafId)) {
      activeTipEdgeIds.push(t.edgeId)
    }
  }
  const leafFocused = opts.tips.some((t) => opts.focusIds.has(t.leafId))
  return {
    hubFocused,
    railActive: hubFocused || leafFocused,
    activeTipEdgeIds: hubFocused
      ? opts.tips.map((t) => t.edgeId)
      : activeTipEdgeIds,
  }
}

/**
 * Vertical run to light for a single leaf on a shared rail — hub port Y to
 * that leaf’s tip Y only (not the whole multi-drop spine).
 */
export function leafRailRunYs(
  hubPortY: number,
  leafTipY: number,
): { y0: number; y1: number } {
  return railYSpan([hubPortY, leafTipY])
}

/** Vertical rail segment — monotonic, no backtracking spur. */
export function verticalRailPts(trunkX: number, y0: number, y1: number): Pt[] {
  if (Math.abs(y0 - y1) < 0.5) return [{ x: trunkX, y: y0 }]
  return [
    { x: trunkX, y: Math.min(y0, y1) },
    { x: trunkX, y: Math.max(y0, y1) },
  ]
}

/**
 * True when a vertical polyline extends past every junction Y (dead overhang).
 * Allow 1px float slack.
 */
export function railHasDeadOverhang(
  railYs: readonly number[],
  junctionYs: readonly number[],
  slack = 1,
): boolean {
  if (railYs.length === 0 || junctionYs.length === 0) return false
  const r0 = Math.min(...railYs)
  const r1 = Math.max(...railYs)
  const j0 = Math.min(...junctionYs)
  const j1 = Math.max(...junctionYs)
  return r0 < j0 - slack || r1 > j1 + slack
}
