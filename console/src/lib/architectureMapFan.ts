/**
 * Same-kind ribbon bundling (#950).
 * Rule: one exit per (kind, source) — split down-path; one entry per
 * (kind, target). Never mix kinds. Inbound must not reuse a side already
 * claimed by a different-kind outbound on that node.
 */

export type Pt = { x: number; y: number }
export type Side = 'l' | 'r' | 't' | 'b'

export type FanMember = {
  id: string
  /** allow | identity | attach | traffic | route — never cross-mix */
  kind: string
  fromId: string
  toId: string
  fromC: Pt
  toC: Pt
}

export type FanOutPlan = {
  fromSide: Side
  memberIds: string[]
}

export type FanInPlan = {
  toSide: Side
  memberIds: string[]
}

export type FanPlans = {
  /** key = `${kind}|${fromId}` */
  out: Map<string, FanOutPlan>
  /** key = `${kind}|${toId}` */
  in: Map<string, FanInPlan>
}

const SIDE_ORDER: Side[] = ['t', 'b', 'l', 'r']

export function facingSide(from: Pt, to: Pt): Side {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'r' : 'l'
  return dy >= 0 ? 'b' : 't'
}

export function pickSide(
  preferred: Side,
  blocked: ReadonlySet<Side>,
): Side {
  if (!blocked.has(preferred)) return preferred
  for (const s of SIDE_ORDER) {
    if (!blocked.has(s)) return s
  }
  return preferred
}

export function centroid(pts: readonly Pt[]): Pt {
  let x = 0
  let y = 0
  for (const p of pts) {
    x += p.x
    y += p.y
  }
  const n = Math.max(1, pts.length)
  return { x: x / n, y: y / n }
}

export function outKey(kind: string, fromId: string): string {
  return `${kind}|${fromId}`
}

export function inKey(kind: string, toId: string): string {
  return `${kind}|${toId}`
}

/** Every drawn edge kind may fan — same-kind only. */
export function canFanKind(_kind: string): boolean {
  return true
}

/**
 * Build fan-out / fan-in side plans. Callers place ports on plan.fromSide /
 * plan.toSide and compute trunk geometry with routeAllowFanOut/In.
 */
export function planRibbonFans(members: readonly FanMember[]): FanPlans {
  const out = new Map<string, FanOutPlan>()
  const inn = new Map<string, FanInPlan>()
  const outSidesByNode = new Map<string, Set<Side>>()

  const byFrom = new Map<string, FanMember[]>()
  const byTo = new Map<string, FanMember[]>()
  for (const m of members) {
    if (!canFanKind(m.kind)) continue
    const fk = outKey(m.kind, m.fromId)
    const tk = inKey(m.kind, m.toId)
    const fl = byFrom.get(fk) ?? []
    fl.push(m)
    byFrom.set(fk, fl)
    const tl = byTo.get(tk) ?? []
    tl.push(m)
    byTo.set(tk, tl)
  }

  for (const [fk, group] of byFrom) {
    if (group.length < 2) continue
    const head = group[0]
    const fromSide = facingSide(
      head.fromC,
      centroid(group.map((g) => g.toC)),
    )
    out.set(fk, {
      fromSide,
      memberIds: group.map((g) => g.id),
    })
    const claimed = outSidesByNode.get(head.fromId) ?? new Set<Side>()
    claimed.add(fromSide)
    outSidesByNode.set(head.fromId, claimed)
  }

  for (const [tk, group] of byTo) {
    if (group.length < 2) continue
    // Always plan fan-in for many→one. Connectors prefers fan-in over each
    // source’s fan-out so we get one entry into the target, not N tips.
    const head = group[0]
    const preferred = facingSide(
      head.toC,
      centroid(group.map((g) => g.fromC)),
    )
    const blocked = outSidesByNode.get(head.toId) ?? new Set<Side>()
    const toSide = pickSide(preferred, blocked)
    inn.set(tk, {
      toSide,
      memberIds: group.map((g) => g.id),
    })
  }

  return { out, in: inn }
}
