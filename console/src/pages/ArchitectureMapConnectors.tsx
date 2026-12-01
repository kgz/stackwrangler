import type { ArchEdge } from '../lib/topology'
import {
  isAllowEdge,
  isAllowEdgeEmphasized,
} from '../lib/architectureMapAllowEdges'
import { NODE_H, NODE_W, type NodePos } from '../lib/architectureMapLayout'
import {
  routeAllowFanIn,
  routeAllowFanOut,
  routeOrthoClear,
  sharedJoinY,
  sharedSplitY,
  type Pt,
  type Rect,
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

/** Match measured .arch-node heights (label wrap + optional status). */
export function estimateArchNodeHeight(node: {
  label: string
  status?: string
}): number {
  const labelLines = node.label.length > 16 ? 2 : 1
  let h =
    NODE_PAD +
    ICON +
    3 +
    14 +
    3 +
    Math.round(12 * 1.3 * labelLines) +
    NODE_PAD
  if (node.status) h += 3 + 22
  return Math.max(NODE_H, h)
}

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

function poly(pts: Pt[]): string {
  let d = `M${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length; i++) d += ` L${pts[i].x} ${pts[i].y}`
  return d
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
): string {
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

  return poly([fromB, ...mid, toB])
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
): string {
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

  /**
   * Same-kind ribbons only. Fan-out = one exit port from a shared source;
   * fan-in = one entry port into a shared target. Never mix kinds.
   */
  const ribbonKind = (p: Prep): string =>
    isAllowEdge(p.edge) ? 'allow' : p.edge.kind

  const canFan = (p: Prep): boolean =>
    p.route === 'outside' || p.edge.kind === 'identity'

  type FanOutPlan = { splitY: number; trunkX: number }
  type FanInPlan = { joinY: number; trunkX: number }
  const fanOutBySource = new Map<string, FanOutPlan>()
  const fanInByTarget = new Map<string, FanInPlan>()

  {
    const byFrom = new Map<string, Prep[]>()
    const byTo = new Map<string, Prep[]>()
    for (const p of prepped) {
      if (!canFan(p)) continue
      const kind = ribbonKind(p)
      const fk = `${kind}|${p.edge.from}|${p.fromSide}`
      const tk = `${kind}|${p.edge.to}|${p.toSide}`
      const fl = byFrom.get(fk) ?? []
      fl.push(p)
      byFrom.set(fk, fl)
      const tl = byTo.get(tk) ?? []
      tl.push(p)
      byTo.set(tk, tl)
    }

    for (const [fk, members] of byFrom) {
      if (members.length < 2) continue
      const p0 = members[0]
      const fromB = portOnSide(
        p0.fromC,
        p0.fromSide,
        portRadius(p0.fromSide, p0.fromH),
        0,
        1,
      )
      const fromS = stubFrom(fromB, p0.fromSide, STUB)
      const toStubs: Pt[] = []
      for (const p of members) {
        const toB = portOnSide(
          p.toC,
          p.toSide,
          portRadius(p.toSide, p.toH, true),
          0,
          1,
        )
        toStubs.push(stubFrom(toB, p.toSide, STUB))
      }
      fanOutBySource.set(fk, {
        splitY: sharedSplitY(fromS, toStubs),
        trunkX: fromS.x,
      })
    }

    for (const [tk, members] of byTo) {
      if (members.length < 2) continue
      // Prefer fan-out when this group already leaves a shared source side.
      if (
        members.every((p) =>
          fanOutBySource.has(
            `${ribbonKind(p)}|${p.edge.from}|${p.fromSide}`,
          ),
        )
      ) {
        continue
      }
      const stubs: Pt[] = []
      let toS: Pt | null = null
      for (const p of members) {
        const fromB = portOnSide(
          p.fromC,
          p.fromSide,
          portRadius(p.fromSide, p.fromH),
          0,
          1,
        )
        stubs.push(stubFrom(fromB, p.fromSide, STUB))
        if (!toS) {
          const toB = portOnSide(
            p.toC,
            p.toSide,
            portRadius(p.toSide, p.toH, true),
            0,
            1,
          )
          toS = stubFrom(toB, p.toSide, STUB)
        }
      }
      if (!toS || stubs.length === 0) continue
      fanInByTarget.set(tk, {
        joinY: sharedJoinY(stubs, toS),
        trunkX: toS.x,
      })
    }
  }

  const paths: Array<{
    edge: ArchEdge
    d: string
    active: boolean
    trace?: 'ok' | 'blocked'
  }> = []
  for (const p of prepped) {
    const ok = outKey(p.edge.from, p.fromSide)
    const ik = inKey(p.edge.to, p.toSide)
    const kind = ribbonKind(p)
    const fanOut = canFan(p)
      ? fanOutBySource.get(`${kind}|${p.edge.from}|${p.fromSide}`)
      : undefined
    const fanIn =
      !fanOut && canFan(p)
        ? fanInByTarget.get(`${kind}|${p.edge.to}|${p.toSide}`)
        : undefined

    const useFanOut = fanOut !== undefined
    const useFanIn = fanIn !== undefined
    const fromSlot = useFanOut
      ? 0
      : (outIndex.get(ok) ?? 0)
    if (!useFanOut) outIndex.set(ok, fromSlot + 1)
    const toSlot = useFanOut || useFanIn ? 0 : (inIndex.get(ik) ?? 0)
    if (!useFanOut && !useFanIn) inIndex.set(ik, toSlot + 1)

    let d: string
    if (useFanOut && fanOut) {
      const fromB = portOnSide(
        p.fromC,
        p.fromSide,
        portRadius(p.fromSide, p.fromH),
        0,
        1,
      )
      const toB = portOnSide(
        p.toC,
        p.toSide,
        portRadius(p.toSide, p.toH, true),
        toSlot,
        1,
      )
      const fromS = stubFrom(fromB, p.fromSide, STUB)
      const toS = stubFrom(toB, p.toSide, STUB)
      const mid = routeAllowFanOut(
        fromS,
        toS,
        fanOut.splitY,
        fanOut.trunkX,
        p.obstacles,
      )
      d = poly([fromB, ...mid, toB])
    } else if (useFanIn && fanIn) {
      const fromB = portOnSide(
        p.fromC,
        p.fromSide,
        portRadius(p.fromSide, p.fromH),
        fromSlot,
        1,
      )
      const toB = portOnSide(
        p.toC,
        p.toSide,
        portRadius(p.toSide, p.toH, true),
        0,
        1,
      )
      const fromS = stubFrom(fromB, p.fromSide, STUB)
      const toS = stubFrom(toB, p.toSide, STUB)
      const mid = routeAllowFanIn(
        fromS,
        toS,
        fanIn.joinY,
        fanIn.trunkX,
        p.obstacles,
      )
      d = poly([fromB, ...mid, toB])
    } else if (p.route === 'outside') {
      d = orthoPorts(
        p.fromC,
        p.toC,
        p.fromSide,
        p.toSide,
        fromSlot,
        outCount.get(ok) ?? 1,
        toSlot,
        inCount.get(ik) ?? 1,
        true,
        p.obstacles,
        p.fromH,
        p.toH,
      )
    } else {
      d = orthoLocal(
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
    }

    paths.push({
      edge: p.edge,
      d,
      active: p.active,
      trace: traceEdgeStatus?.get(p.edge.id),
    })
  }

  paths.sort((a, b) => Number(a.active) - Number(b.active))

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
      {paths.map(({ edge, d, active, trace }) => {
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
        const marker =
          trace === 'ok'
            ? 'url(#arch-arrow-trace-ok)'
            : trace === 'blocked'
              ? 'url(#arch-arrow-trace-blocked)'
              : active
                ? 'url(#arch-arrow-active)'
                : 'url(#arch-arrow)'
        return (
          <path
            key={edge.id}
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
