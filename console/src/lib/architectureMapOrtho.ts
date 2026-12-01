/**
 * Orthogonal edge routing that skirts node boxes (#950).
 * Connectors feed endpoint centers + obstacle rects; we pick a clear L/Z path.
 */

export type Pt = { x: number; y: number }
export type Rect = { x: number; y: number; w: number; h: number }

/** Extra clearance around cards (status / label sit near the bottom). */
const PAD = 18

export function inflate(r: Rect, pad = PAD): Rect {
  return {
    x: r.x - pad,
    y: r.y - pad,
    w: r.w + pad * 2,
    h: r.h + pad * 2,
  }
}

/** Axis-aligned segment vs axis-aligned rect (inclusive edges). */
export function segmentHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  const minX = Math.min(a.x, b.x)
  const maxX = Math.max(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxY = Math.max(a.y, b.y)
  const rx2 = r.x + r.w
  const ry2 = r.y + r.h
  // Degenerate point segment
  if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5) {
    return a.x >= r.x && a.x <= rx2 && a.y >= r.y && a.y <= ry2
  }
  // Horizontal
  if (Math.abs(a.y - b.y) < 0.5) {
    const y = a.y
    if (y < r.y || y > ry2) return false
    return maxX >= r.x && minX <= rx2
  }
  // Vertical
  if (Math.abs(a.x - b.x) < 0.5) {
    const x = a.x
    if (x < r.x || x > rx2) return false
    return maxY >= r.y && minY <= ry2
  }
  // Non-ortho — treat as bbox overlap of the segment AABB
  return !(maxX < r.x || minX > rx2 || maxY < r.y || minY > ry2)
}

export function polyHitsObstacles(
  pts: readonly Pt[],
  obstacles: readonly Rect[],
): boolean {
  if (pts.length < 2 || obstacles.length === 0) return false
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    for (const o of obstacles) {
      if (segmentHitsRect(a, b, o)) return true
    }
  }
  return false
}

function polyLen(pts: readonly Pt[]): number {
  let n = 0
  for (let i = 1; i < pts.length; i++) {
    n += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
  }
  return n
}

/** Classic mid-X Z path between stubs. */
function pathMidX(fromS: Pt, toS: Pt, midX: number): Pt[] {
  if (Math.abs(fromS.x - toS.x) < 0.5 || Math.abs(fromS.y - toS.y) < 0.5) {
    return [fromS, toS]
  }
  return [
    fromS,
    { x: midX, y: fromS.y },
    { x: midX, y: toS.y },
    toS,
  ]
}

/** Classic mid-Y Z path between stubs. */
function pathMidY(fromS: Pt, toS: Pt, midY: number): Pt[] {
  if (Math.abs(fromS.x - toS.x) < 0.5 || Math.abs(fromS.y - toS.y) < 0.5) {
    return [fromS, toS]
  }
  return [
    fromS,
    { x: fromS.x, y: midY },
    { x: toS.x, y: midY },
    toS,
  ]
}

/**
 * Build an ortho polyline from stub→stub that avoids inflated obstacles.
 * Prefers short clear paths; falls back to the default mid-X route.
 */
export function routeOrthoClear(
  fromS: Pt,
  toS: Pt,
  obstacles: readonly Rect[],
): Pt[] {
  const inflated = obstacles.map((o) => inflate(o))
  const defaultMidX = (fromS.x + toS.x) / 2
  const defaultMidY = (fromS.y + toS.y) / 2

  const candidates: Pt[][] = [
    pathMidX(fromS, toS, defaultMidX),
    pathMidY(fromS, toS, defaultMidY),
  ]

  if (inflated.length > 0) {
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    for (const o of inflated) {
      left = Math.min(left, o.x)
      right = Math.max(right, o.x + o.w)
      top = Math.min(top, o.y)
      bottom = Math.max(bottom, o.y + o.h)
    }
    candidates.push(
      pathMidX(fromS, toS, left - 12),
      pathMidX(fromS, toS, right + 12),
      pathMidY(fromS, toS, top - 12),
      pathMidY(fromS, toS, bottom + 12),
    )
    // Skirt: horizontal then vertical around the obstacle cluster.
    candidates.push(
      [
        fromS,
        { x: left - 12, y: fromS.y },
        { x: left - 12, y: toS.y },
        toS,
      ],
      [
        fromS,
        { x: right + 12, y: fromS.y },
        { x: right + 12, y: toS.y },
        toS,
      ],
      [
        fromS,
        { x: fromS.x, y: top - 12 },
        { x: toS.x, y: top - 12 },
        toS,
      ],
      [
        fromS,
        { x: fromS.x, y: bottom + 12 },
        { x: toS.x, y: bottom + 12 },
        toS,
      ],
    )
  }

  let best: Pt[] | null = null
  let bestLen = Infinity
  for (const c of candidates) {
    if (polyHitsObstacles(c, inflated)) continue
    const len = polyLen(c)
    if (len < bestLen) {
      bestLen = len
      best = c
    }
  }
  return best ?? pathMidX(fromS, toS, defaultMidX)
}

/**
 * Fan paths must keep the planned joinY/splitY — ±Y detours make a ladder
 * when each member picks a different bus (#950 ECS attach mess).
 * Dodge by nudging trunkX only.
 */
function pickClearFanLockedY(
  base: Pt[],
  obstacles: readonly Rect[],
  trunkX: number,
  axis: 'in' | 'out',
): Pt[] {
  const inflated = obstacles.map((o) => inflate(o))
  if (!polyHitsObstacles(base, inflated)) return base

  const nudges = [0, 28, -28, 56, -56, 84, -84]
  for (const dx of nudges) {
    if (dx === 0) continue
    const altX = trunkX + dx
    const c = base.map((p) =>
      Math.abs(p.x - trunkX) < 0.5 ? { x: altX, y: p.y } : p,
    )
    // Keep endpoint stubs: for fan-in last point is toS; for fan-out first is fromS
    if (axis === 'in' && c.length > 0) {
      c[c.length - 1] = base[base.length - 1]!
    }
    if (axis === 'out' && c.length > 0) {
      c[0] = base[0]!
    }
    if (!polyHitsObstacles(c, inflated)) return c
  }
  // Prefer the locked-Y base even if it clips — never invent a second bus Y.
  return base
}

/**
 * Fan-in: same-kind sources drop to a shared collector Y, merge onto trunkX,
 * then one vertical into a single target port (#950).
 */
export function routeAllowFanIn(
  fromS: Pt,
  toS: Pt,
  joinY: number,
  trunkX: number,
  obstacles: readonly Rect[] = [],
): Pt[] {
  const base: Pt[] = [
    fromS,
    { x: fromS.x, y: joinY },
    { x: trunkX, y: joinY },
    { x: trunkX, y: toS.y },
    toS,
  ]
  return pickClearFanLockedY(base, obstacles, trunkX, 'in')
}

/**
 * Fan-out: leave one shared trunk from a single source port, split at splitY,
 * then branch to each target (same-kind only).
 */
export function routeAllowFanOut(
  fromS: Pt,
  toS: Pt,
  splitY: number,
  trunkX: number,
  obstacles: readonly Rect[] = [],
): Pt[] {
  const base: Pt[] = [
    fromS,
    { x: trunkX, y: fromS.y },
    { x: trunkX, y: splitY },
    { x: toS.x, y: splitY },
    toS,
  ]
  return pickClearFanLockedY(base, obstacles, trunkX, 'out')
}

/**
 * Split a fan-out polyline so the shared trunk is drawn once.
 * mid is stub→stub from routeAllowFanOut; ports are prepended/appended by caller.
 */
export function splitFanOutPath(
  fromB: Pt,
  mid: readonly Pt[],
  toB: Pt,
  trunkX: number,
): { trunk: Pt[]; branch: Pt[] } {
  let lastTrunk = 0
  for (let i = 0; i < mid.length; i++) {
    if (Math.abs(mid[i].x - trunkX) < 0.5) lastTrunk = i
  }
  const trunk = [fromB, ...mid.slice(0, lastTrunk + 1)]
  const branch = [...mid.slice(lastTrunk), toB]
  return { trunk, branch }
}

/**
 * Split a fan-in polyline so the shared trunk into the target is drawn once.
 */
export function splitFanInPath(
  fromB: Pt,
  mid: readonly Pt[],
  toB: Pt,
  trunkX: number,
): { spur: Pt[]; trunk: Pt[] } {
  let firstTrunk = Math.max(0, mid.length - 1)
  for (let i = 0; i < mid.length; i++) {
    if (Math.abs(mid[i].x - trunkX) < 0.5) {
      firstTrunk = i
      break
    }
  }
  const spur = [fromB, ...mid.slice(0, firstTrunk + 1)]
  const trunk = [...mid.slice(firstTrunk), toB]
  return { spur, trunk }
}

/** Pick a shared collector Y for sources fanning into one target. */
export function sharedJoinY(
  fromStubs: readonly Pt[],
  toStub: Pt,
): number {
  if (fromStubs.length === 0) return toStub.y
  const below = Math.max(...fromStubs.map((p) => p.y))
  const above = Math.min(...fromStubs.map((p) => p.y))
  // Sources above target → join just under the lowest source
  if (below < toStub.y - 8) return below + 24
  // Sources below target → join just above the highest source
  if (above > toStub.y + 8) return above - 24
  return (below + toStub.y) / 2
}

/** Pick a shared split Y for one source fanning out to many targets. */
export function sharedSplitY(
  fromStub: Pt,
  toStubs: readonly Pt[],
): number {
  if (toStubs.length === 0) return fromStub.y
  const below = Math.max(...toStubs.map((p) => p.y))
  const above = Math.min(...toStubs.map((p) => p.y))
  // Targets above source → split just above the source
  if (below < fromStub.y - 8) return fromStub.y - 24
  // Targets below source → split just under the source
  if (above > fromStub.y + 8) return fromStub.y + 24
  return (fromStub.y + above) / 2
}
