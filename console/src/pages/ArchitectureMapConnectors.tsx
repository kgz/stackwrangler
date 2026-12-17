import type { ArchEdge } from '../lib/topology'
import {
  isAllowEdge,
  isAllowEdgeEmphasized,
} from '../lib/architectureMapAllowEdges'
import {
  estimateArchNodeHeight,
  NODE_H,
  NODE_W,
  type NodePos,
} from '../lib/architectureMapLayout'
import {
  facingSide as fanFacingSide,
  inKey as fanInKey,
  outKey as fanOutKey,
  planRibbonFans,
} from '../lib/architectureMapFan'
import { planFanEdgeHighlight } from '../lib/architectureMapFanHighlight'
import {
  fanOutRailTipYs,
  leafRailRunYs,
  railFanHighlight,
  railYSpan,
  verticalRailPts,
} from '../lib/architectureMapRail'
import {
  pickHorizontalHighway,
  pickVerticalHighway,
  railXForSide,
  routeAllowFanIn,
  routeAllowFanOut,
  routeOrthoClear,
  segmentsOf,
  sharedJoinY,
  sharedSplitY,
  splitFanInPath,
  splitFanOutPath,
  svgPathWithHumps,
  clampRailToGap,
  settleRail,
  wallBehindStub,
  tipFromVerticalRail,
  tipIntoVerticalRail,
  tipPathIntoPort,
  type Pt,
  type Rect,
  type Seg,
} from '../lib/architectureMapOrtho'

/** Must match .arch-node icon geometry in ArchitectureMapPage.css */
const NODE_PAD = 4
const ICON = 48
const ICON_CX = NODE_W / 2
const ICON_CY = NODE_PAD + ICON / 2
/** Fallback when a node isn’t in cardHeightById (obstacle pad). */
const CARD_H_FALLBACK = NODE_H + 28
const ARROW_PAD = 3
/** Short stub — long stubs read as floating gaps off the border. */
const STUB = 8
const PORT_GAP = 14
/**
 * IAM Allow hops shorter than this use the same local ortho as traffic.
 * Longer hops use a vertical-first outside L (clear of the VPC mid-band).
 */
const SHORT_ALLOW_PX = NODE_W * 2.5

type Side = 'l' | 'r' | 't' | 'b'
type AllowRoute = 'local' | 'outside'

export { estimateArchNodeHeight }

function centerOf(pos: NodePos | undefined): Pt | null {
  if (!pos) return null
  return { x: pos.x + ICON_CX, y: pos.y + ICON_CY }
}

function facingSide(from: Pt, to: Pt): Side {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'r' : 'l'
  return dy >= 0 ? 'b' : 't'
}

/**
 * Distance from icon-center to the card outline (not the 48px icon).
 * Bottom uses per-node cardH so ports meet the painted border.
 */
function portRadius(side: Side, cardH: number, arrow = false): number {
  const pad = arrow ? ARROW_PAD : 0
  switch (side) {
    case 'l':
    case 'r':
      return NODE_W / 2 + pad
    case 't':
      return ICON_CY + pad
    case 'b':
      return cardH - ICON_CY + pad
  }
}

function portOnSide(
  center: Pt,
  side: Side,
  half: number,
  slot: number,
  slots: number,
): Pt {
  const along =
    side === 'l' || side === 'r' ? ICON - 10 : NODE_W - 24
  const span = Math.min(along, Math.max(0, slots - 1) * PORT_GAP)
  const origin = slots <= 1 ? 0 : -span / 2
  const offset = slots <= 1 ? 0 : origin + slot * (span / Math.max(1, slots - 1))
  switch (side) {
    case 'r':
      return { x: center.x + half, y: center.y + offset }
    case 'l':
      return { x: center.x - half, y: center.y + offset }
    case 'b':
      return { x: center.x + offset, y: center.y + half }
    case 't':
      return { x: center.x + offset, y: center.y - half }
  }
}

function stubFrom(port: Pt, side: Side, dist: number): Pt {
  switch (side) {
    case 'r':
      return { x: port.x + dist, y: port.y }
    case 'l':
      return { x: port.x - dist, y: port.y }
    case 'b':
      return { x: port.x, y: port.y + dist }
    case 't':
      return { x: port.x, y: port.y - dist }
  }
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function allowOutsideSides(fromC: Pt, toC: Pt): { fromSide: Side; toSide: Side } {
  // Vertical-first: leave toward the other row, enter from the side facing source.
  const fromSide: Side =
    Math.abs(toC.y - fromC.y) < 8
      ? facingSide(fromC, toC)
      : toC.y < fromC.y
        ? 't'
        : 'b'
  const toSide: Side =
    Math.abs(toC.y - fromC.y) < 8
      ? facingSide(toC, fromC)
      : toC.x < fromC.x
        ? 'r'
        : toC.x > fromC.x
          ? 'l'
          : facingSide(toC, fromC)
  return { fromSide, toSide }
}

function orthoPorts(
  fromC: Pt,
  toC: Pt,
  fromSide: Side,
  toSide: Side,
  fromSlot: number,
  fromSlots: number,
  toSlot: number,
  toSlots: number,
  verticalFirst: boolean,
  obstacles: readonly Rect[],
  fromH: number,
  toH: number,
): Pt[] {
  const fromB = portOnSide(
    fromC,
    fromSide,
    portRadius(fromSide, fromH),
    fromSlot,
    fromSlots,
  )
  const toB = portOnSide(
    toC,
    toSide,
    portRadius(toSide, toH, true),
    toSlot,
    toSlots,
  )
  const fromS = stubFrom(fromB, fromSide, STUB)
  const toS = stubFrom(toB, toSide, STUB)

  let mid: Pt[]
  if (verticalFirst && obstacles.length === 0) {
    mid =
      Math.abs(fromS.x - toS.x) < 0.5 || Math.abs(fromS.y - toS.y) < 0.5
        ? [fromS, toS]
        : [fromS, { x: fromS.x, y: toS.y }, toS]
  } else {
    mid = routeOrthoClear(fromS, toS, obstacles)
  }

  return [fromB, ...mid, toB]
}

/** Local ortho (same as traffic) — short hops; skirts other node boxes. */
function orthoLocal(
  fromC: Pt,
  toC: Pt,
  fromSlot: number,
  fromSlots: number,
  toSlot: number,
  toSlots: number,
  obstacles: readonly Rect[],
  fromH: number,
  toH: number,
): Pt[] {
  return orthoPorts(
    fromC,
    toC,
    facingSide(fromC, toC),
    facingSide(toC, fromC),
    fromSlot,
    fromSlots,
    toSlot,
    toSlots,
    false,
    obstacles,
    fromH,
    toH,
  )
}

function nodeRect(pos: NodePos, h: number): Rect {
  return { x: pos.x, y: pos.y, w: NODE_W, h }
}

export function ArchitectureMapConnectors({
  width,
  height,
  edges,
  positions,
  cardHeightById,
  selectedId,
  activeEdgeIds,
  allowFocusIds,
  showAllAllowEdges = false,
  traceEdgeStatus,
}: {
  width: number
  height: number
  edges: ArchEdge[]
  positions: Map<string, NodePos>
  /** Painted .arch-node heights — ports snap to these, not NODE_H+pad. */
  cardHeightById?: ReadonlyMap<string, number>
  selectedId: string | null
  activeEdgeIds: Set<string>
  /** Hover/selection ids — yellow Allows go full opacity when touched. */
  allowFocusIds?: ReadonlySet<string>
  showAllAllowEdges?: boolean
  /** When set, light path edges green/red and dim the rest (#921). */
  traceEdgeStatus?: Map<string, 'ok' | 'blocked'>
}) {
  if (width === 0 || height === 0) return null

  const allowFocus = allowFocusIds ?? new Set<string>()
  const heightOf = (id: string): number =>
    cardHeightById?.get(id) ?? CARD_H_FALLBACK
  const allRects = new Map<string, Rect>()
  for (const [id, pos] of positions) {
    allRects.set(id, nodeRect(pos, heightOf(id)))
  }

  type Prep = {
    edge: ArchEdge
    fromC: Pt
    toC: Pt
    fromSide: Side
    toSide: Side
    fromH: number
    toH: number
    route: AllowRoute | 'default'
    active: boolean
    obstacles: Rect[]
  }
  const prepped: Prep[] = []
  for (const edge of edges) {
    const fromC = centerOf(positions.get(edge.from))
    const toC = centerOf(positions.get(edge.to))
    if (!fromC || !toC) continue

    const obstacles: Rect[] = []
    for (const [id, rect] of allRects) {
      if (id === edge.from || id === edge.to) continue
      obstacles.push(rect)
    }

    const traceStatus = traceEdgeStatus?.get(edge.id)
    let active: boolean
    if (traceEdgeStatus) {
      active = Boolean(traceStatus)
    } else if (isAllowEdge(edge)) {
      active = isAllowEdgeEmphasized(edge, {
        showAllAllowEdges,
        focusIds: allowFocus,
      })
    } else {
      // Idle guides stay drawn at 80%; hover/selection flow bumps to full.
      active =
        allowFocus.has(edge.from) ||
        allowFocus.has(edge.to) ||
        (Boolean(selectedId) && activeEdgeIds.has(edge.id))
    }

    const fromH = heightOf(edge.from)
    const toH = heightOf(edge.to)

    if (isAllowEdge(edge) && dist(fromC, toC) > SHORT_ALLOW_PX) {
      const sides = allowOutsideSides(fromC, toC)
      prepped.push({
        edge,
        fromC,
        toC,
        fromSide: sides.fromSide,
        toSide: sides.toSide,
        fromH,
        toH,
        route: 'outside',
        active,
        obstacles,
      })
      continue
    }

    prepped.push({
      edge,
      fromC,
      toC,
      fromSide: facingSide(fromC, toC),
      toSide: facingSide(toC, fromC),
      fromH,
      toH,
      route: isAllowEdge(edge) ? 'local' : 'default',
      active,
      obstacles,
    })
  }

  const outCount = new Map<string, number>()
  const outIndex = new Map<string, number>()
  const inCount = new Map<string, number>()
  const inIndex = new Map<string, number>()
  const outKey = (n: string, s: Side) => `${n}|${s}`
  const inKey = (n: string, s: Side) => `${n}|${s}`

  for (const p of prepped) {
    const ok = outKey(p.edge.from, p.fromSide)
    outCount.set(ok, (outCount.get(ok) ?? 0) + 1)
    const ik = inKey(p.edge.to, p.toSide)
    inCount.set(ik, (inCount.get(ik) ?? 0) + 1)
  }

  prepped.sort((a, b) => {
    if (a.edge.from !== b.edge.from) return a.edge.from.localeCompare(b.edge.from)
    return a.toC.y - b.toC.y || a.toC.x - b.toC.x
  })

  const ribbonKind = (p: Prep): string =>
    isAllowEdge(p.edge) ? 'allow' : p.edge.kind

  const fanPlans = planRibbonFans(
    prepped.map((p) => ({
      id: p.edge.id,
      kind: ribbonKind(p),
      fromId: p.edge.from,
      toId: p.edge.to,
      fromC: p.fromC,
      toC: p.toC,
    })),
  )

  type GeomFanOut = {
    /** rail = join early on vertical; bus = long-allow outside highway */
    style: 'rail' | 'bus'
    fromSide: Side
    splitY: number
    trunkX: number
    busMinX: number
    busMaxX: number
    railY0: number
    railY1: number
  }
  type GeomFanIn = {
    style: 'rail' | 'bus'
    toSide: Side
    joinY: number
    trunkX: number
    busMinX: number
    busMaxX: number
    railY0: number
    railY1: number
  }
  const fanOutGeom = new Map<string, GeomFanOut>()
  const fanInGeom = new Map<string, GeomFanIn>()

  for (const [fk, plan] of fanPlans.out) {
    const members = prepped.filter(
      (p) => fanOutKey(ribbonKind(p), p.edge.from) === fk,
    )
    if (members.length === 0) continue
    const p0 = members[0]
    const fromB = portOnSide(
      p0.fromC,
      plan.fromSide,
      portRadius(plan.fromSide, p0.fromH),
      0,
      1,
    )
    const fromS = stubFrom(fromB, plan.fromSide, STUB)
    const toStubs: Pt[] = []
    for (const p of members) {
      const toSide = fanFacingSide(p.toC, p0.fromC)
      const toB = portOnSide(
        p.toC,
        toSide,
        portRadius(toSide, p.toH, true),
        0,
        1,
      )
      toStubs.push(stubFrom(toB, toSide, STUB))
    }
    // The hub joins the bus through its trunk, so its stub x is not an end.
    const xs = toStubs.map((s) => s.x)
    const busMinX = Math.min(...xs)
    const busMaxX = Math.max(...xs)
    const pickMinX = Math.min(busMinX, fromS.x)
    const pickMaxX = Math.max(busMaxX, fromS.x)
    // Foreign cards for highway pick. Endpoints stay free for short stubs;
    // long-allow buses still clear every card face (see cardsAll below).
    const foreign: Rect[] = []
    for (const [id, rect] of allRects) {
      if (id === p0.edge.from) continue
      if (members.some((m) => m.edge.to === id)) continue
      foreign.push(rect)
    }
    const cardsAll: Rect[] = [...allRects.values()]
    // Long allows → outside PCB rail. Local fans (ECS attach etc.) keep a
    // join next to the stubs — outside-cloud highways turn into a massive grid.
    const longAllowFan =
      members.every((m) => isAllowEdge(m.edge)) &&
      members.some((m) => dist(m.fromC, m.toC) > SHORT_ALLOW_PX)
    const preferredSplit = longAllowFan
      ? fromS.y -
        Math.sign(fromS.y - (toStubs[0]?.y ?? fromS.y) || 1) * 48
      : sharedSplitY(fromS, toStubs, plan.fromSide)
    const splitY = longAllowFan
      ? pickHorizontalHighway(pickMinX, pickMaxX, preferredSplit, cardsAll)
      : preferredSplit
    const towardX =
      toStubs.reduce((s, t) => s + t.x, 0) / Math.max(1, toStubs.length)
    const laneX = railXForSide(fromS.x, plan.fromSide, towardX)
    const preferredTrunk = longAllowFan
      ? laneX
      : clampRailToGap(
          laneX,
          fromS.x,
          plan.fromSide,
          toStubs.map((t) => t.x),
        )
    // Edges whose target has a fan-in plan draw as fan-in — exclude their
    // tip Y or the rail grows a dead overhang past the last real T.
    const fanInTargetIds = new Set(
      members
        .filter((m) =>
          fanPlans.in.has(fanInKey(ribbonKind(m), m.edge.to)),
        )
        .map((m) => m.edge.to),
    )
    const tipYs = fanOutRailTipYs(
      members.map((m, i) => ({
        toId: m.edge.to,
        toStubY: toStubs[i]!.y,
      })),
      fanInTargetIds,
    )
    // All members prefer fan-in → no fan-out rail for this group.
    if (tipYs.length === 0 && !longAllowFan) continue
    const { y0: railY0, y1: railY1 } = railYSpan(
      tipYs.length > 0 ? [fromS.y, ...tipYs] : [fromS.y],
    )
    // Local rails: only foreign obstacles so the trunk stays next to stubs.
    // Long-allow: clear all faces. Always block the hub card for t/b so the
    // spine can’t run through it.
    const hubRect = allRects.get(p0.edge.from)
    const wall = wallBehindStub(fromS.x, plan.fromSide)
    const vertObs = longAllowFan
      ? cardsAll
      : [...foreign, ...(hubRect ? [hubRect] : []), ...(wall ? [wall] : [])]
    const pickedTrunk = pickVerticalHighway(
      longAllowFan ? fromS.y : railY0,
      longAllowFan ? splitY : railY1,
      preferredTrunk,
      vertObs,
    )
    // The hub's own inflated rect can push the pick past the members.
    const trunkX = longAllowFan
      ? pickedTrunk
      : settleRail(
          pickedTrunk,
          fromS.x,
          plan.fromSide,
          toStubs.map((t) => t.x),
          railY0,
          railY1,
          foreign,
          fromS.y,
        )
    fanOutGeom.set(fk, {
      style: longAllowFan ? 'bus' : 'rail',
      fromSide: plan.fromSide,
      splitY,
      trunkX,
      busMinX: Math.min(busMinX, trunkX),
      busMaxX: Math.max(busMaxX, trunkX),
      railY0,
      railY1,
    })
  }

  for (const [tk, plan] of fanPlans.in) {
    const members = prepped.filter(
      (p) => fanInKey(ribbonKind(p), p.edge.to) === tk,
    )
    if (members.length === 0) continue
    const p0 = members[0]
    const toB = portOnSide(
      p0.toC,
      plan.toSide,
      portRadius(plan.toSide, p0.toH, true),
      0,
      1,
    )
    const toS = stubFrom(toB, plan.toSide, STUB)
    const fromStubs: Pt[] = []
    for (const p of members) {
      const fromSide = fanFacingSide(p.fromC, p0.toC)
      const fromB = portOnSide(
        p.fromC,
        fromSide,
        portRadius(fromSide, p.fromH),
        0,
        1,
      )
      fromStubs.push(stubFrom(fromB, fromSide, STUB))
    }
    const xs = fromStubs.map((s) => s.x)
    const busMinX = Math.min(...xs)
    const busMaxX = Math.max(...xs)
    const pickMinX = Math.min(busMinX, toS.x)
    const pickMaxX = Math.max(busMaxX, toS.x)
    const foreign: Rect[] = []
    for (const [id, rect] of allRects) {
      if (id === p0.edge.to) continue
      if (members.some((m) => m.edge.from === id)) continue
      foreign.push(rect)
    }
    const cardsAll: Rect[] = [...allRects.values()]
    const longAllowFan =
      members.every((m) => isAllowEdge(m.edge)) &&
      members.some((m) => dist(m.fromC, m.toC) > SHORT_ALLOW_PX)
    const preferredJoin = longAllowFan
      ? toS.y - 48
      : sharedJoinY(fromStubs, toS, plan.toSide)
    // Bus / long-allow: never paint the shared horizontal through card faces.
    // Local rail fans keep sharedJoinY (short tips at stub Y onto a nearby rail).
    const joinY = longAllowFan
      ? pickHorizontalHighway(pickMinX, pickMaxX, preferredJoin, cardsAll)
      : preferredJoin
    const towardX =
      fromStubs.reduce((s, t) => s + t.x, 0) / Math.max(1, fromStubs.length)
    const laneX = railXForSide(toS.x, plan.toSide, towardX)
    const preferredTrunk = longAllowFan
      ? laneX
      : clampRailToGap(
          laneX,
          toS.x,
          plan.toSide,
          fromStubs.map((t) => t.x),
        )
    const stubYs = fromStubs.map((s) => s.y)
    // Include hub port Y — excluding it left the rail floating below/above the
    // port T (looked like a dead spur + tip-only highlight into the card).
    const { y0: railY0, y1: railY1 } = railYSpan([...stubYs, toS.y])
    const hubRect = allRects.get(p0.edge.to)
    const wall = wallBehindStub(toS.x, plan.toSide)
    const vertObs = longAllowFan
      ? cardsAll
      : [...foreign, ...(hubRect ? [hubRect] : []), ...(wall ? [wall] : [])]
    const pickedTrunk = pickVerticalHighway(
      longAllowFan ? joinY : railY0,
      longAllowFan ? toS.y : railY1,
      preferredTrunk,
      vertObs,
    )
    const trunkX = longAllowFan
      ? pickedTrunk
      : settleRail(
          pickedTrunk,
          toS.x,
          plan.toSide,
          fromStubs.map((t) => t.x),
          railY0,
          railY1,
          foreign,
          toS.y,
        )
    fanInGeom.set(tk, {
      style: longAllowFan ? 'bus' : 'rail',
      toSide: plan.toSide,
      joinY,
      trunkX,
      busMinX: Math.min(busMinX, trunkX),
      busMaxX: Math.max(busMaxX, trunkX),
      railY0,
      railY1,
    })
  }

  /**
   * Fan trunks drawn once so stacked 80% paths don’t composite to ~100%.
   * Branches/spurs keep per-edge tips + arrows.
   */
  type PathDraw = {
    key: string
    edge: ArchEdge
    pts: Pt[]
    active: boolean
    trace?: 'ok' | 'blocked'
    /** Trunk has no arrow; fan-in trunk keeps the tip arrow. */
    marker: boolean
  }
  const paths: PathDraw[] = []
  const drawnTrunk = new Set<string>()
  /** One stub per source onto a shared trunk X — never two outs to the 1 line. */
  const drawnRailExit = new Set<string>()
  const claimRailExit = (nodeId: string, trunkX: number): boolean => {
    const k = `${nodeId}|${Math.round(trunkX)}`
    if (drawnRailExit.has(k)) return false
    drawnRailExit.add(k)
    return true
  }
  for (const p of prepped) {
    const kind = ribbonKind(p)
    const foKey = fanOutKey(kind, p.edge.from)
    const fiKey = fanInKey(kind, p.edge.to)
    // Prefer fan-in when many sources hit one node — otherwise each source’s
    // fan-out draws its own tip into the same card (1 spine → 2 paths in).
    const fanIn = fanInGeom.get(fiKey)
    const fanOut = fanIn ? undefined : fanOutGeom.get(foKey)

    const fromSide = fanOut?.fromSide ?? p.fromSide
    const toSide = fanIn?.toSide ?? p.toSide
    const ok = outKey(p.edge.from, fromSide)
    const ik = inKey(p.edge.to, toSide)

    const useFanOut = fanOut !== undefined
    const useFanIn = fanIn !== undefined
    // Fan edges share one rail stub — do not burn port slots (that spawned a
    // second exit beside the rail tip).
    let fromSlot = 0
    let toSlot = 0
    if (!useFanOut && !useFanIn) {
      fromSlot = outIndex.get(ok) ?? 0
      outIndex.set(ok, fromSlot + 1)
      toSlot = inIndex.get(ik) ?? 0
      inIndex.set(ik, toSlot + 1)
    }

    const branchToSide = useFanOut
      ? fanFacingSide(p.toC, p.fromC)
      : toSide

    const trace = traceEdgeStatus?.get(p.edge.id)

    if (useFanOut && fanOut) {
      const fromB = portOnSide(
        p.fromC,
        fromSide,
        portRadius(fromSide, p.fromH),
        0,
        1,
      )
      const toB = portOnSide(
        p.toC,
        branchToSide,
        portRadius(branchToSide, p.toH, true),
        0,
        1,
      )
      const fromS = stubFrom(fromB, fromSide, STUB)
      const toS = stubFrom(toB, branchToSide, STUB)
      const siblings = prepped.filter(
        (m) => fanOutKey(ribbonKind(m), m.edge.from) === foKey,
      )
      // Skip edges that prefer fan-in — they must not paint a tip on this rail.
      if (
        fanPlans.in.has(fanInKey(kind, p.edge.to))
      ) {
        continue
      }
      const hi = planFanEdgeHighlight(
        p.edge.from,
        p.edge.id,
        p.active,
        allowFocus,
      )
      const railHi = railFanHighlight({
        hubId: p.edge.from,
        focusIds: allowFocus,
        tips: siblings
          .filter((m) => !fanPlans.in.has(fanInKey(ribbonKind(m), m.edge.to)))
          .map((m) => ({ edgeId: m.edge.id, leafId: m.edge.to })),
      })
      if (fanOut.style === 'rail') {
        // Join early: exit stub + vertical rail (no fold past last T).
        if (!drawnTrunk.has(foKey)) {
          drawnTrunk.add(foKey)
          if (claimRailExit(p.edge.from, fanOut.trunkX)) {
            paths.push({
              key: `exit-out:${foKey}`,
              edge: p.edge,
              pts: [fromB, fromS, { x: fanOut.trunkX, y: fromS.y }],
              active: railHi.railActive,
              marker: false,
            })
          }
          // Full spine only when hub focused — leaf uses tip↔exit run below.
          paths.push({
            key: `trunk-out:${foKey}`,
            edge: p.edge,
            pts: verticalRailPts(
              fanOut.trunkX,
              fanOut.railY0,
              fanOut.railY1,
            ),
            active: railHi.hubFocused,
            marker: false,
          })
        }
        const tipOn = railHi.activeTipEdgeIds.includes(p.edge.id)
        if (tipOn && !railHi.hubFocused) {
          const run = leafRailRunYs(fromS.y, toS.y)
          paths.push({
            key: `${p.edge.id}:rail-run`,
            edge: p.edge,
            pts: verticalRailPts(fanOut.trunkX, run.y0, run.y1),
            active: true,
            marker: false,
          })
        }
        paths.push({
          key: p.edge.id,
          edge: p.edge,
          pts: tipFromVerticalRail(fanOut.trunkX, toS, toB),
          active: tipOn,
          trace,
          marker: true,
        })
        continue
      }
      const mid = routeAllowFanOut(
        fromS,
        toS,
        fanOut.splitY,
        fanOut.trunkX,
        p.obstacles,
      )
      const { trunk } = splitFanOutPath(fromB, mid, toB, fanOut.trunkX)
      if (!drawnTrunk.has(foKey)) {
        drawnTrunk.add(foKey)
        paths.push({
          key: `trunk-out:${foKey}`,
          edge: p.edge,
          pts: trunk,
          active: hi.hubActive,
          marker: false,
        })
        if (fanOut.busMaxX - fanOut.busMinX > 1) {
          paths.push({
            key: `bus-out:${foKey}`,
            edge: p.edge,
            pts: [
              { x: fanOut.busMinX, y: fanOut.splitY },
              { x: fanOut.busMaxX, y: fanOut.splitY },
            ],
            active: hi.hubActive,
            marker: false,
          })
        }
      }
      paths.push({
        key: p.edge.id,
        edge: p.edge,
        pts: tipPathIntoPort(fanOut.splitY, toS, toB, branchToSide),
        active: hi.leafActive,
        trace,
        marker: true,
      })
      continue
    }

    if (useFanIn && fanIn) {
      const fromB = portOnSide(
        p.fromC,
        fromSide,
        portRadius(fromSide, p.fromH),
        fromSlot,
        1,
      )
      const toB = portOnSide(
        p.toC,
        toSide,
        portRadius(toSide, p.toH, true),
        0,
        1,
      )
      const fromS = stubFrom(fromB, fromSide, STUB)
      const toS = stubFrom(toB, toSide, STUB)
      const siblings = prepped.filter(
        (m) => fanInKey(ribbonKind(m), m.edge.to) === fiKey,
      )
      const hi = planFanEdgeHighlight(
        p.edge.to,
        p.edge.id,
        p.active,
        allowFocus,
      )
      const railHi = railFanHighlight({
        hubId: p.edge.to,
        focusIds: allowFocus,
        tips: siblings.map((m) => ({
          edgeId: m.edge.id,
          leafId: m.edge.from,
        })),
      })
      if (fanIn.style === 'rail') {
        // Full spine + port when hub focused; leaf lights tip↔port only.
        if (!drawnTrunk.has(fiKey)) {
          drawnTrunk.add(fiKey)
          paths.push({
            key: `trunk-in:${fiKey}`,
            edge: p.edge,
            pts: verticalRailPts(fanIn.trunkX, fanIn.railY0, fanIn.railY1),
            active: railHi.hubFocused,
            marker: false,
          })
          paths.push({
            key: `port-in:${fiKey}`,
            edge: p.edge,
            pts: [
              { x: fanIn.trunkX, y: toS.y },
              toS,
              toB,
            ],
            active: railHi.railActive,
            marker: true,
          })
        }
        // One stub per source onto a shared trunk X — 2nd fan reuses it.
        const tipOn = railHi.activeTipEdgeIds.includes(p.edge.id)
        if (tipOn && !railHi.hubFocused) {
          const run = leafRailRunYs(toS.y, fromS.y)
          paths.push({
            key: `${p.edge.id}:rail-run`,
            edge: p.edge,
            pts: verticalRailPts(fanIn.trunkX, run.y0, run.y1),
            active: true,
            marker: false,
          })
        }
        if (claimRailExit(p.edge.from, fanIn.trunkX)) {
          paths.push({
            key: p.edge.id,
            edge: p.edge,
            pts: tipIntoVerticalRail(fromB, fromS, fanIn.trunkX),
            active: tipOn,
            trace,
            marker: false,
          })
        }
        continue
      }
      const mid = routeAllowFanIn(
        fromS,
        toS,
        fanIn.joinY,
        fanIn.trunkX,
        p.obstacles,
      )
      const { trunk } = splitFanInPath(fromB, mid, toB, fanIn.trunkX)
      const junctionY = fanIn.joinY
      if (!drawnTrunk.has(fiKey)) {
        drawnTrunk.add(fiKey)
        if (fanIn.busMaxX - fanIn.busMinX > 1) {
          paths.push({
            key: `bus-in:${fiKey}`,
            edge: p.edge,
            pts: [
              { x: fanIn.busMinX, y: junctionY },
              { x: fanIn.busMaxX, y: junctionY },
            ],
            active: hi.hubActive,
            marker: false,
          })
        }
        paths.push({
          key: `trunk-in:${fiKey}`,
          edge: p.edge,
          pts: trunk,
          active: hi.hubActive,
          marker: true,
        })
      }
      paths.push({
        key: p.edge.id,
        edge: p.edge,
        pts: [fromB, fromS, { x: fromS.x, y: junctionY }],
        active: hi.leafActive,
        trace,
        marker: false,
      })
      continue
    }

    const pts =
      p.route === 'outside'
        ? orthoPorts(
            p.fromC,
            p.toC,
            fromSide,
            toSide,
            fromSlot,
            outCount.get(ok) ?? 1,
            toSlot,
            inCount.get(ik) ?? 1,
            true,
            p.obstacles,
            p.fromH,
            p.toH,
          )
        : orthoLocal(
            p.fromC,
            p.toC,
            fromSlot,
            outCount.get(ok) ?? 1,
            toSlot,
            inCount.get(ik) ?? 1,
            p.obstacles,
            p.fromH,
            p.toH,
          )

    paths.push({
      key: p.edge.id,
      edge: p.edge,
      pts,
      active: p.active,
      trace,
      marker: true,
    })
  }

  paths.sort((a, b) => Number(a.active) - Number(b.active))

  // Foreign verticals for schematic crossover humps (per path).
  const segsByKey = new Map<string, Seg[]>()
  for (const p of paths) {
    segsByKey.set(p.key, segmentsOf(p.pts))
  }
  const allSegs: { key: string; seg: Seg }[] = []
  for (const [key, segs] of segsByKey) {
    for (const seg of segs) allSegs.push({ key, seg })
  }

  return (
    <svg
      className="arch-connectors"
      width={width}
      height={height}
      aria-hidden="true"
    >
      <defs>
        <marker
          id="arch-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" fill="var(--awsbox-quiet)" />
        </marker>
        <marker
          id="arch-arrow-active"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" fill="var(--awsbox-link)" />
        </marker>
        <marker
          id="arch-arrow-trace-ok"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" fill="var(--awsbox-success, #3d8f6a)" />
        </marker>
        <marker
          id="arch-arrow-trace-blocked"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" fill="var(--awsbox-danger, #c45c5c)" />
        </marker>
      </defs>
      {paths.map(({ key, edge, pts, active, trace, marker: wantMarker }) => {
        const foreign = allSegs
          .filter((s) => s.key !== key)
          .map((s) => s.seg)
        const d = svgPathWithHumps(pts, foreign)
        const traceClass =
          trace === 'ok'
            ? ' is-trace-ok'
            : trace === 'blocked'
              ? ' is-trace-blocked'
              : traceEdgeStatus
                ? ' is-dim'
                : active
                  ? ' is-active'
                  : ''
        const marker = !wantMarker
          ? undefined
          : trace === 'ok'
            ? 'url(#arch-arrow-trace-ok)'
            : trace === 'blocked'
              ? 'url(#arch-arrow-trace-blocked)'
              : active
                ? 'url(#arch-arrow-active)'
                : 'url(#arch-arrow)'
        return (
          <path
            key={key}
            d={d}
            className={`arch-conn arch-conn-${edge.kind}${traceClass}`}
            markerEnd={marker}
          >
            <title>
              {edge.kind}: {edge.proof}
            </title>
          </path>
        )
      })}
    </svg>
  )
}
