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

export type Side = 'l' | 'r' | 't' | 'b'

/** Pick a shared collector Y for sources fanning into one target. */
export function sharedJoinY(
  fromStubs: readonly Pt[],
  toStub: Pt,
  toSide?: Side,
): number {
  if (fromStubs.length === 0) return toStub.y
  const below = Math.max(...fromStubs.map((p) => p.y))
  const above = Math.min(...fromStubs.map((p) => p.y))
  let y: number
  // Sources above target → join just under the lowest source
  if (below < toStub.y - 8) y = below + 24
  // Sources below target → join just above the highest source
  else if (above > toStub.y + 8) y = above - 24
  else y = (below + toStub.y) / 2
  // Top/bottom entry: bus must sit outside the stub or the vertical trunk
  // pierces the card and the tip arrow U-turns (#950 horizontal-through).
  if (toSide === 't') return Math.min(y, toStub.y)
  if (toSide === 'b') return Math.max(y, toStub.y)
  return y
}

/** Pick a shared split Y for one source fanning out to many targets. */
export function sharedSplitY(
  fromStub: Pt,
  toStubs: readonly Pt[],
  fromSide?: Side,
): number {
  if (toStubs.length === 0) return fromStub.y
  const below = Math.max(...toStubs.map((p) => p.y))
  const above = Math.min(...toStubs.map((p) => p.y))
  let y: number
  // Targets above source → split just above the source
  if (below < fromStub.y - 8) y = fromStub.y - 24
  // Targets below source → split just under the source
  else if (above > fromStub.y + 8) y = fromStub.y + 24
  else y = (fromStub.y + above) / 2
  if (fromSide === 't') return Math.min(y, fromStub.y)
  if (fromSide === 'b') return Math.max(y, fromStub.y)
  return y
}

const HIGHWAY_MARGIN = 12

type Span = { a: number; b: number }

function mergeSpans(spans: Span[]): Span[] {
  if (spans.length === 0) return []
  const sorted = [...spans].sort((p, q) => p.a - q.a)
  const out: Span[] = [{ ...sorted[0]! }]
  for (let i = 1; i < sorted.length; i++) {
    const s = sorted[i]!
    const last = out[out.length - 1]!
    if (s.a <= last.b + 1) last.b = Math.max(last.b, s.b)
    else out.push({ ...s })
  }
  return out
}

/**
 * Free corridors along an axis given blocked spans. Always includes
 * outside-above and outside-below the whole cloud (true PCB highways).
 */
function freeCorridorValues(
  blocked: Span[],
  preferred: number,
): number[] {
  const merged = mergeSpans(blocked)
  if (merged.length === 0) return [preferred]

  const cloudLo = merged[0]!.a
  const cloudHi = merged[merged.length - 1]!.b
  const candidates: number[] = [
    cloudLo - HIGHWAY_MARGIN,
    cloudHi + HIGHWAY_MARGIN,
  ]
  if (
    preferred < cloudLo - HIGHWAY_MARGIN ||
    preferred > cloudHi + HIGHWAY_MARGIN ||
    !merged.some((s) => preferred >= s.a && preferred <= s.b)
  ) {
    candidates.push(preferred)
  }
  for (let i = 0; i < merged.length - 1; i++) {
    const gapA = merged[i]!.b
    const gapB = merged[i + 1]!.a
    if (gapB - gapA < HIGHWAY_MARGIN * 2) continue
    candidates.push((gapA + gapB) / 2)
    if (preferred > gapA + HIGHWAY_MARGIN && preferred < gapB - HIGHWAY_MARGIN) {
      candidates.push(preferred)
    }
  }
  // Closest clear candidate to preferred wins
  let best = candidates[0]!
  let bestDist = Math.abs(best - preferred)
  for (const c of candidates) {
    const d = Math.abs(c - preferred)
    if (d < bestDist) {
      best = c
      bestDist = d
    }
  }
  return [best]
}

/**
 * Horizontal highway for span [x0,x1]: pick a Y in a free row
 * (gutter between cards, or above/below the whole cloud). Never a
 * mid-card Y that “almost” works — dense maps have no clear mid row.
 * Only long-allow fan buses use this; local fans and tips keep their short
 * join at stub Y and can still cross a card face.
 */
export function pickHorizontalHighway(
  x0: number,
  x1: number,
  preferredY: number,
  obstacles: readonly Rect[],
): number {
  const lo = Math.min(x0, x1)
  const hi = Math.max(x0, x1)
  if (hi - lo < 1) return preferredY
  const inflated = obstacles
    .map((o) => inflate(o))
    .filter((o) => o.x < hi && o.x + o.w > lo)
  const blocked: Span[] = inflated.map((o) => ({ a: o.y, b: o.y + o.h }))
  return freeCorridorValues(blocked, preferredY)[0]!
}

/**
 * Vertical highway for span [y0,y1]: pick an X in a free column.
 * Callers must pass a SHORT span (hub stub → bus only), not the full
 * fan height — otherwise the trunk flees outside the whole graph.
 */
export function pickVerticalHighway(
  y0: number,
  y1: number,
  preferredX: number,
  obstacles: readonly Rect[],
): number {
  const lo = Math.min(y0, y1)
  const hi = Math.max(y0, y1)
  if (hi - lo < 1) return preferredX
  const inflated = obstacles
    .map((o) => inflate(o))
    .filter((o) => o.y < hi && o.y + o.h > lo)
  const blocked: Span[] = inflated.map((o) => ({ a: o.x, b: o.x + o.w }))
  return freeCorridorValues(blocked, preferredX)[0]!
}

/**
 * Tip drop into a port: last segment must be the short stub→port along the
 * side normal — never a mid-card horizontal ending with a sideways arrow on top.
 */
export function tipPathIntoPort(
  busY: number,
  stub: Pt,
  port: Pt,
  side: Side,
): Pt[] {
  // Approach on the stub’s outward axis only; bus delivers to (stub.x, busY).
  const onBus = { x: stub.x, y: busY }
  if (side === 't' || side === 'b') {
    // Vertical drop must not start inside the card — clamp to stub Y first.
    const outsideY =
      side === 't' ? Math.min(busY, stub.y) : Math.max(busY, stub.y)
    return [
      { x: stub.x, y: outsideY },
      stub,
      port,
    ]
  }
  if (Math.abs(busY - stub.y) < 0.5) return [onBus, stub, port]
  return [onBus, stub, port]
}

/** Clear air between a vertical rail and the card stub (PCB channel). */
export const RAIL_GUTTER = 28

/**
 * Push the vertical highway off the card edge into a dedicated lane.
 * Top/bottom stubs must NOT use stubX — that parks the spine through the card.
 */
export function railXForSide(
  stubX: number,
  side: Side,
  /** For t/b: bias the lane toward this X (member cloud). */
  towardX?: number,
): number {
  if (side === 'l') return stubX - RAIL_GUTTER
  if (side === 'r') return stubX + RAIL_GUTTER
  if (towardX != null && towardX > stubX) return stubX + RAIL_GUTTER
  return stubX - RAIL_GUTTER
}

/**
 * Blocks everything behind a hub's stub so a rail can't be picked on the far
 * side of the hub, which would run the exit spine straight through its card.
 * Only left/right stubs have a "behind"; top/bottom return null.
 */
export function wallBehindStub(hubStubX: number, side: Side): Rect | null {
  const FAR = 1e6
  if (side === 'r') return { x: -FAR, y: -FAR, w: FAR + hubStubX, h: 2 * FAR }
  if (side === 'l') return { x: hubStubX, y: -FAR, w: FAR, h: 2 * FAR }
  return null
}

/**
 * A local rail must sit in the air between the hub stub and the member stubs.
 * When that gap is narrower than RAIL_GUTTER the default lane lands inside the
 * member cards (arrows then point back out of the card), so use the gap middle.
 */
export function clampRailToGap(
  preferredX: number,
  hubStubX: number,
  side: Side,
  memberStubXs: readonly number[],
): number {
  if (side === 'r') {
    const ahead = memberStubXs.filter((x) => x > hubStubX)
    if (ahead.length === 0) return preferredX
    const near = Math.min(...ahead)
    return preferredX < near ? preferredX : hubStubX + (near - hubStubX) / 2
  }
  if (side === 'l') {
    const ahead = memberStubXs.filter((x) => x < hubStubX)
    if (ahead.length === 0) return preferredX
    const near = Math.max(...ahead)
    return preferredX > near ? preferredX : hubStubX - (hubStubX - near) / 2
  }
  return preferredX
}

/**
 * Clamp the picked rail into the hub gap. A card on the hub's row counts as
 * a member (the exit run must not cross it); falls back to the picked rail
 * if the clamped spine would land on a card.
 */
export function settleRail(
  pickedX: number,
  hubStubX: number,
  side: Side,
  memberStubXs: readonly number[],
  y0: number,
  y1: number,
  cards: readonly Rect[],
  rowY: number,
): number {
  const inRow = cards.filter((c) => rowY >= c.y && rowY <= c.y + c.h)
  const rowEdges =
    side === 'r'
      ? inRow.filter((c) => c.x > hubStubX).map((c) => c.x)
      : inRow.filter((c) => c.x + c.w < hubStubX).map((c) => c.x + c.w)
  const clamped = clampRailToGap(pickedX, hubStubX, side, [
    ...memberStubXs,
    ...rowEdges,
  ])
  const lo = Math.min(y0, y1)
  const hi = Math.max(y0, y1)
  const slack = 4
  const hits = (x: number) =>
    cards.some(
      (c) =>
        x >= c.x - slack &&
        x <= c.x + c.w + slack &&
        hi >= c.y &&
        lo <= c.y + c.h,
    )
  if (!hits(clamped)) return clamped
  // Narrow gap with a card further down: slide along the gap to a free column.
  const dir = side === 'r' ? 1 : -1
  const gapEnd = hubStubX + dir * Math.abs(clamped - hubStubX) * 2
  for (let step = 12; ; step += 4) {
    const x = hubStubX + dir * step
    if (dir * (x - gapEnd) >= 0) break
    if (!hits(x)) return x
  }
  return pickedX
}

/** True when a horizontal at y across [x0,x1] clips any card body. */
export function horizontalPiercesCards(
  y: number,
  x0: number,
  x1: number,
  cards: readonly Rect[],
  slack = 0.5,
): boolean {
  const lo = Math.min(x0, x1)
  const hi = Math.max(x0, x1)
  for (const c of cards) {
    if (y < c.y - slack || y > c.y + c.h + slack) continue
    if (hi < c.x - slack || lo > c.x + c.w + slack) continue
    return true
  }
  return false
}

export type Seg = { a: Pt; b: Pt }

export function segmentsOf(pts: readonly Pt[]): Seg[] {
  const out: Seg[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    out.push({ a: pts[i]!, b: pts[i + 1]! })
  }
  return out
}

/** True interior H×V crossing (not a T-junction at an endpoint). */
export function hvCrossing(h: Seg, v: Seg, joinEps = 2): Pt | null {
  const hHoriz = Math.abs(h.a.y - h.b.y) < 0.5
  const vVert = Math.abs(v.a.x - v.b.x) < 0.5
  if (!hHoriz || !vVert) return null
  const y = h.a.y
  const x = v.a.x
  const hLo = Math.min(h.a.x, h.b.x)
  const hHi = Math.max(h.a.x, h.b.x)
  const vLo = Math.min(v.a.y, v.b.y)
  const vHi = Math.max(v.a.y, v.b.y)
  // Strict interior — endpoints are joins, not crossovers
  if (x <= hLo + 0.5 || x >= hHi - 0.5) return null
  if (y <= vLo + 0.5 || y >= vHi - 0.5) return null
  // T-junction: either segment ends on the crossing (bus meets trunk, tip meets rail)
  for (const e of [h.a, h.b, v.a, v.b]) {
    if (Math.hypot(e.x - x, e.y - y) <= joinEps) return null
  }
  return { x, y }
}

/**
 * Local fan-in: join each source into the vertical rail at its own stub Y
 * (no drop to a distant joinY — that squared U is the “multiple paths” grid).
 * Do NOT detour onto a far highway Y here — that left horizontals ending
 * mid-air when the rail span didn’t include the detour.
 */
export function tipIntoVerticalRail(
  fromB: Pt,
  fromS: Pt,
  trunkX: number,
): Pt[] {
  return [fromB, fromS, { x: trunkX, y: fromS.y }]
}

/** Local fan-out tip: leave the vertical rail at the target’s stub Y. */
export function tipFromVerticalRail(
  trunkX: number,
  toS: Pt,
  toB: Pt,
): Pt[] {
  return [{ x: trunkX, y: toS.y }, toS, toB]
}

/**
 * SVG path for a polyline with electronics-style humps where horizontals
 * cross foreign verticals (schematic bridge).
 */
export function svgPathWithHumps(
  pts: readonly Pt[],
  foreign: readonly Seg[],
  r = 5,
): string {
  if (pts.length === 0) return ''
  let d = `M${pts[0]!.x} ${pts[0]!.y}`
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!
    const b = pts[i + 1]!
    const horiz = Math.abs(a.y - b.y) < 0.5
    if (!horiz) {
      d += ` L${b.x} ${b.y}`
      continue
    }
    const y = a.y
    const left = a.x < b.x
    const crosses: number[] = []
    for (const v of foreign) {
      const hit = hvCrossing({ a, b }, v)
      if (!hit) continue
      if (Math.abs(hit.x - a.x) < r + 1 || Math.abs(hit.x - b.x) < r + 1) {
        continue
      }
      crosses.push(hit.x)
    }
    crosses.sort((p, q) => (left ? p - q : q - p))
    let curX = a.x
    for (const cx of crosses) {
      const before = left ? cx - r : cx + r
      const after = left ? cx + r : cx - r
      d += ` L${before} ${y}`
      // Semicircle bump “over” the vertical (upward)
      d += ` A${r} ${r} 0 0 ${left ? 1 : 0} ${after} ${y}`
      curX = after
    }
    if (Math.abs(curX - b.x) > 0.5 || crosses.length === 0) {
      d += ` L${b.x} ${b.y}`
    }
  }
  return d
}
