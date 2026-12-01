import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import { isAllowEdge } from './architectureMapAllowEdges.ts'
import type { ArchEdge, ArchNode } from './topology'

export type NodePos = { id: string; x: number; y: number }
export type VpcHull = {
  x: number
  y: number
  w: number
  h: number
  label: string
}

export type MapLayout = {
  positions: Map<string, NodePos>
  width: number
  height: number
  hull: VpcHull | null
}

export const NODE_W = 120
export const NODE_H = 96
const PAD = 40
const NODE_GAP = 72
/** Keep opaque node icons clear of the dashed VPC hull stroke. */
const VPC_INSET = { top: 56, left: 28, bottom: 28, right: 28 }

const elk = new ELK()

/**
 * Clear air between stacked card bottoms→tops (#950).
 * Must clear status/label rows — ELK NODE_H alone under-packs painted cards.
 */
export const SIBLING_GUTTER = 28

/** Vertical pitch for same-kind stacks after ELK / pin passes (#950). */
const SIBLING_GAP = SIBLING_GUTTER

/** Match painted .arch-node height (status + rare label wrap). */
export function estimateArchNodeHeight(node: {
  label: string
  status?: string
}): number {
  let h = node.status ? 119 : NODE_H
  if (node.label.length > 22) h += 16
  return h
}

/** Kinds that ELK parks inside the VPC compound (hull membership). */
export function inVpc(n: ArchNode): boolean {
  return (
    n.kind === 'igw' ||
    n.kind === 'nat' ||
    n.kind === 'alb' ||
    n.kind === 'target-group' ||
    n.kind === 'subnet' ||
    n.kind === 'ec2' ||
    n.kind === 'asg' ||
    n.kind === 'ecs-cluster' ||
    n.kind === 'ecs-service' ||
    n.kind === 'lambda' ||
    n.kind === 'rds'
  )
}

/** True when node boxes overlap (or sit closer than `gap` px). */
export function boxesOverlap(
  a: NodePos,
  b: NodePos,
  gap = 24,
  ah = NODE_H,
  bh = NODE_H,
): boolean {
  return !(
    a.x + NODE_W + gap <= b.x ||
    b.x + NODE_W + gap <= a.x ||
    a.y + ah + gap <= b.y ||
    b.y + bh + gap <= a.y
  )
}

function placeClearOf(
  positions: Map<string, NodePos>,
  id: string,
  x: number,
  y: number,
  ignore: Set<string>,
): NodePos {
  let next = { id, x, y }
  for (let attempt = 0; attempt < 12; attempt++) {
    let hit = false
    for (const [otherId, other] of positions) {
      if (otherId === id || ignore.has(otherId)) continue
      if (boxesOverlap(next, other)) {
        hit = true
        next = { id, x: next.x + NODE_W + NODE_GAP, y: next.y }
        break
      }
    }
    if (!hit) break
  }
  positions.set(id, next)
  return next
}

/**
 * Park RDS at the VPC top-right and IAM roles that Allow it just outside
 * that corner. Do not drag S3/other outsides — R53→S3 traffic must stay
 * on the edge row, not through the IAM slot.
 */
function pinRdsBesideIamAllows(
  positions: Map<string, NodePos>,
  hull: VpcHull,
  nodes: ArchNode[],
  edges: ArchEdge[],
): VpcHull {
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]))
  const rdsIds = nodes.filter((n) => n.kind === 'rds').map((n) => n.id)
  if (rdsIds.length === 0) return hull

  const rolesToRds = new Set<string>()
  for (const e of edges) {
    if (!isAllowEdge(e)) continue
    if (kindById.get(e.from) !== 'iam-role') continue
    if (kindById.get(e.to) !== 'rds') continue
    rolesToRds.add(e.from)
  }
  if (rolesToRds.size === 0) return hull

  const moved = new Set<string>()

  // Clear a right column inside the hull for RDS (stack if several).
  let innerRight = hull.x + VPC_INSET.left
  for (const [id, pos] of positions) {
    if (kindById.get(id) === 'rds') continue
    if (
      pos.x >= hull.x &&
      pos.x + NODE_W <= hull.x + hull.w + 1 &&
      pos.y >= hull.y &&
      pos.y + NODE_H <= hull.y + hull.h + 1
    ) {
      innerRight = Math.max(innerRight, pos.x + NODE_W + NODE_GAP)
    }
  }

  const rdsX = Math.max(innerRight, hull.x + VPC_INSET.left)
  let rdsY = hull.y + VPC_INSET.top
  for (const rdsId of rdsIds) {
    if (!positions.has(rdsId)) continue
    placeClearOf(positions, rdsId, rdsX, rdsY, moved)
    moved.add(rdsId)
    rdsY += NODE_H + SIBLING_GAP
  }

  let maxRdsRight = hull.x + VPC_INSET.left
  let maxRdsBottom = hull.y + VPC_INSET.top
  for (const rdsId of rdsIds) {
    const p = positions.get(rdsId)
    if (!p) continue
    maxRdsRight = Math.max(maxRdsRight, p.x + NODE_W)
    maxRdsBottom = Math.max(maxRdsBottom, p.y + NODE_H)
  }
  const nextHull: VpcHull = {
    ...hull,
    w: Math.max(hull.w, maxRdsRight + VPC_INSET.right - hull.x),
    h: Math.max(hull.h, maxRdsBottom + VPC_INSET.bottom - hull.y),
  }

  let roleY = hull.y + VPC_INSET.top
  for (const roleId of rolesToRds) {
    if (!positions.has(roleId)) continue
    placeClearOf(
      positions,
      roleId,
      nextHull.x + nextHull.w + NODE_GAP,
      roleY,
      moved,
    )
    moved.add(roleId)
    roleY += NODE_H + SIBLING_GAP
  }

  return nextHull
}

/**
 * Keep SQS / staff users off the Internet → VPC ingress strip so ortho
 * edges do not draw through them (#950).
 */
function clearUsersToVpcCorridor(
  positions: Map<string, NodePos>,
  hull: VpcHull,
  nodes: ArchNode[],
): void {
  const users = positions.get('users')
  if (!users) return

  const stripLeft = Math.min(users.x, hull.x) - 8
  const stripRight = Math.max(users.x + NODE_W, hull.x) + 8
  const stripTop = Math.min(users.y, hull.y) - 8
  const stripBot = Math.max(users.y + NODE_H, hull.y + hull.h) + 8

  // Park past the IAM column that pinRdsBesideIamAllows may have filled.
  const parkX = hull.x + hull.w + NODE_GAP + NODE_W + NODE_GAP
  let parkY = hull.y + VPC_INSET.top
  const moved = new Set<string>()

  for (const n of nodes) {
    if (n.kind !== 'sqs') continue
    const p = positions.get(n.id)
    if (!p) continue
    const overlapsX = !(p.x + NODE_W < stripLeft || p.x > stripRight)
    const overlapsY = !(p.y + NODE_H < stripTop || p.y > stripBot)
    if (!overlapsX || !overlapsY) continue
    placeClearOf(positions, n.id, parkX, parkY, moved)
    moved.add(n.id)
    parkY += NODE_H + SIBLING_GAP
  }
}

/**
 * Re-pack same-kind nodes that share a column (±24px) to even vertical pitch.
 * Shifts the whole column right if it lands on another kind (#950).
 */
function packSiblingColumns(
  positions: Map<string, NodePos>,
  nodes: ArchNode[],
  kinds: ReadonlySet<ArchNode['kind']>,
  heightById: ReadonlyMap<string, number> = new Map(),
): void {
  const hOf = (id: string) => heightById.get(id) ?? NODE_H
  const byKind = new Map<ArchNode['kind'], string[]>()
  for (const n of nodes) {
    if (!kinds.has(n.kind)) continue
    if (!positions.has(n.id)) continue
    const list = byKind.get(n.kind) ?? []
    list.push(n.id)
    byKind.set(n.kind, list)
  }

  for (const ids of byKind.values()) {
    if (ids.length < 2) continue
    const cols = new Map<number, string[]>()
    for (const id of ids) {
      const p = positions.get(id)
      if (!p) continue
      const key = Math.round(p.x / 24) * 24
      const list = cols.get(key) ?? []
      list.push(id)
      cols.set(key, list)
    }
    for (const col of cols.values()) {
      if (col.length < 2) continue
      col.sort((a, b) => (positions.get(a)?.y ?? 0) - (positions.get(b)?.y ?? 0))
      const first = positions.get(col[0])
      if (!first) continue
      let y = first.y
      const x0 = first.x
      for (const id of col) {
        const cur = positions.get(id)
        if (!cur) continue
        positions.set(id, { ...cur, x: x0, y })
        y += hOf(id) + SIBLING_GAP
      }
      const colSet = new Set(col)
      for (let nudge = 0; nudge < 8; nudge++) {
        let hit = false
        for (const id of col) {
          const a = positions.get(id)
          if (!a) continue
          for (const [oid, b] of positions) {
            if (colSet.has(oid)) continue
            if (boxesOverlap(a, b, 8, hOf(id), hOf(oid))) {
              hit = true
              break
            }
          }
          if (hit) break
        }
        if (!hit) break
        for (const id of col) {
          const cur = positions.get(id)
          if (!cur) continue
          positions.set(id, { ...cur, x: cur.x + NODE_W + NODE_GAP })
        }
      }
    }
  }
}

/** Layer hint so ELK keeps left→right flow like a mind map / data-flow. */
function layerHint(kind: ArchNode['kind']): string {
  switch (kind) {
    case 'users':
      return '0'
    case 'route53':
      return '1'
    case 's3':
      return '2'
    case 'igw':
    case 'nat':
    case 'alb':
    case 'target-group':
    case 'subnet':
      return '3'
    case 'asg':
      return '4'
    case 'ec2':
    case 'ecs-service':
      return '5'
    case 'ecs-cluster':
    case 'lambda':
      return '6'
    case 'iam-role':
      return '7'
    case 'rds':
      return '8'
    case 'sqs':
      // Beside VPC / data — not on the Internet→IGW ingress strip (#950).
      return '8'
    case 'iam-user':
      return '9'
    default:
      return '7'
  }
}

function flattenPositions(
  node: ElkNode,
  offsetX: number,
  offsetY: number,
  into: Map<string, NodePos>,
): void {
  const x = offsetX + (node.x ?? 0)
  const y = offsetY + (node.y ?? 0)
  if (node.id !== 'root' && node.id !== 'vpc-group') {
    into.set(node.id, { id: node.id, x, y })
  }
  for (const child of node.children ?? []) {
    // Children of compound nodes are relative to the parent
    const childOffsetX = node.id === 'root' ? offsetX : x
    const childOffsetY = node.id === 'root' ? offsetY : y
    flattenPositions(child, childOffsetX, childOffsetY, into)
  }
}

/**
 * Automatic layout via elkjs — feed nodes/edges, get non-overlapping positions.
 * https://www.eclipse.org/elk/reference/algorithms/org-eclipse-elk-layered.html
 */
export async function layoutArchitectureMap(
  nodes: ArchNode[],
  edges: ArchEdge[],
  vpcLabel: string,
): Promise<MapLayout> {
  const drawable = nodes.filter(
    (n) => n.kind !== 'iam-allows' && n.kind !== 'vpc',
  )
  const vpcKids = drawable.filter(inVpc)
  const outer = drawable.filter((n) => !inVpc(n))
  const ids = new Set(drawable.map((n) => n.id))

  const child = (n: ArchNode): ElkNode => ({
    id: n.id,
    width: NODE_W,
    // Painted cards with status are taller than NODE_H — lie to ELK or they stack overlapping (#950).
    height: estimateArchNodeHeight(n),
    layoutOptions: {
      'elk.layered.layering.layerConstraint': 'NONE',
      'org.eclipse.elk.layered.layering.layerConstraint': 'NONE',
      // Soft layer preference via node priority (higher = earlier for LEFT→RIGHT? use partition)
      'partitioning.partition': layerHint(n.kind),
    },
  })

  const children: ElkNode[] = outer.map(child)
  if (vpcKids.length > 0) {
    children.push({
      id: 'vpc-group',
      layoutOptions: {
        'elk.padding': `[top=${VPC_INSET.top},left=${VPC_INSET.left},bottom=${VPC_INSET.bottom},right=${VPC_INSET.right}]`,
        'partitioning.partition': '3',
      },
      children: vpcKids.map(child),
    })
  }

  // Allow edges are placed by pinRdsBesideIamAllows — keep them out of ELK
  // so they don't drag IAM/RDS across the VPC mid-band.
  const elkEdges = edges
    .filter((e) => ids.has(e.from) && ids.has(e.to) && !isAllowEdge(e))
    .map((e) => ({
      id: e.id,
      sources: [e.from],
      targets: [e.to],
    }))

  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '72',
      'elk.spacing.edgeNode': '40',
      'elk.spacing.edgeEdge': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '120',
      'elk.layered.spacing.edgeNodeBetweenLayers': '56',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.edgeRouting.selfLoopDistribution': 'EQUALLY',
      'elk.partitioning.activate': 'true',
      'elk.padding': '[top=32,left=32,bottom=48,right=32]',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': '88',
    },
    children,
    edges: elkEdges,
  }

  let laid: ElkNode
  try {
    laid = await elk.layout(graph)
  } catch {
    // Fallback: simple grid if elk fails
    const positions = new Map<string, NodePos>()
    drawable.forEach((n, i) => {
      positions.set(n.id, {
        id: n.id,
        x: PAD + (i % 6) * (NODE_W + 40),
        y: PAD + Math.floor(i / 6) * (NODE_H + 32),
      })
    })
    return {
      positions,
      width: 900,
      height: 500,
      hull: null,
    }
  }

  const positions = new Map<string, NodePos>()
  flattenPositions(laid, PAD, PAD, positions)

  let hull: VpcHull | null = null
  const vpcElk = laid.children?.find((c) => c.id === 'vpc-group')
  if (vpcElk && vpcKids.length > 0) {
    hull = {
      x: PAD + (vpcElk.x ?? 0),
      y: PAD + (vpcElk.y ?? 0),
      w: vpcElk.width ?? 0,
      h: vpcElk.height ?? 0,
      label: vpcLabel,
    }
    hull = pinRdsBesideIamAllows(positions, hull, drawable, edges)
    clearUsersToVpcCorridor(positions, hull, drawable)
  }

  const heightById = new Map(
    drawable.map((n) => [n.id, estimateArchNodeHeight(n)] as const),
  )

  packSiblingColumns(
    positions,
    drawable,
    new Set([
      'rds',
      'sqs',
      's3',
      'lambda',
      'ec2',
      'subnet',
      'alb',
      'target-group',
      'ecs-service',
      'ecs-cluster',
    ]),
    heightById,
  )

  let maxX = PAD
  let maxY = PAD
  for (const p of positions.values()) {
    maxX = Math.max(maxX, p.x + NODE_W)
    maxY = Math.max(maxY, p.y + (heightById.get(p.id) ?? NODE_H))
  }
  if (hull) {
    maxX = Math.max(maxX, hull.x + hull.w)
    maxY = Math.max(maxY, hull.y + hull.h)
  }

  return {
    positions,
    width: Math.max(560, maxX + PAD),
    height: Math.max(320, maxY + PAD),
    hull,
  }
}

const EDGE_KIND_RANK: Record<ArchEdge['kind'], number> = {
  traffic: 5,
  attach: 4,
  route: 3,
  identity: 2,
  allow: 1,
}

/** Collapse Allow hubs onto their roles for drawing (IAM sits mid-edge). */
export function edgesForMindMap(
  edges: ArchEdge[],
  nodes: ArchNode[],
): ArchEdge[] {
  const hubToRole = new Map<string, string>()
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]))
  for (const n of nodes) {
    if (n.kind === 'iam-allows' && n.roleId) hubToRole.set(n.id, n.roleId)
  }

  // One drawn join per from→to (keeps strongest kind) — stops double gold lines
  const best = new Map<string, ArchEdge>()
  for (const e of edges) {
    const from = hubToRole.get(e.from) ?? e.from
    const to = hubToRole.get(e.to) ?? e.to
    if (from === to) continue
    const key = `${from}->${to}`
    const next = { ...e, id: `${key}:${e.kind}`, from, to }
    const prev = best.get(key)
    if (!prev || EDGE_KIND_RANK[next.kind] > EDGE_KIND_RANK[prev.kind]) {
      best.set(key, next)
    }
  }
  const out = [...best.values()]

  // Prefer ALB → ASG → EC2 over ALB → EC2 when both exist — the direct
  // join draws straight through the ASG box and looks like a broken stub.
  const asgMembers = new Map<string, Set<string>>()
  const albToAsg = new Map<string, Set<string>>()
  for (const e of out) {
    if (kindById.get(e.from) === 'asg' && kindById.get(e.to) === 'ec2') {
      const set = asgMembers.get(e.from) ?? new Set()
      set.add(e.to)
      asgMembers.set(e.from, set)
    }
    if (kindById.get(e.from) === 'alb' && kindById.get(e.to) === 'asg') {
      const set = albToAsg.get(e.from) ?? new Set()
      set.add(e.to)
      albToAsg.set(e.from, set)
    }
  }
  return out.filter((e) => {
    if (kindById.get(e.from) !== 'alb' || kindById.get(e.to) !== 'ec2') {
      return true
    }
    for (const asgId of albToAsg.get(e.from) ?? []) {
      if (asgMembers.get(asgId)?.has(e.to)) return false
    }
    return true
  })
}

/**
 * When optional TG / ECS-service nodes are visible, prefer ALB→TG→… hops
 * over short-circuit ALB→target edges kept for toggles-off density (#914).
 */
export function preferDetailedHops(
  edges: ArchEdge[],
  nodes: ArchNode[],
): ArchEdge[] {
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]))
  const visible = new Set(nodes.map((n) => n.id))

  const albToTg = new Map<string, Set<string>>()
  const tgToEc2 = new Map<string, Set<string>>()
  const tgToAsg = new Map<string, Set<string>>()
  const tgToSvc = new Map<string, Set<string>>()
  const svcToCluster = new Map<string, Set<string>>()

  for (const e of edges) {
    if (!visible.has(e.from) || !visible.has(e.to)) continue
    const fk = kindById.get(e.from)
    const tk = kindById.get(e.to)
    const add = (m: Map<string, Set<string>>, a: string, b: string) => {
      const set = m.get(a) ?? new Set<string>()
      set.add(b)
      m.set(a, set)
    }
    if (fk === 'alb' && tk === 'target-group') add(albToTg, e.from, e.to)
    if (fk === 'target-group' && tk === 'ec2') add(tgToEc2, e.from, e.to)
    if (fk === 'target-group' && tk === 'asg') add(tgToAsg, e.from, e.to)
    if (fk === 'target-group' && tk === 'ecs-service') add(tgToSvc, e.from, e.to)
    if (fk === 'ecs-service' && tk === 'ecs-cluster') {
      add(svcToCluster, e.from, e.to)
    }
  }

  return edges.filter((e) => {
    const fk = kindById.get(e.from)
    const tk = kindById.get(e.to)
    if (fk !== 'alb') return true

    if (tk === 'ec2') {
      for (const tgId of albToTg.get(e.from) ?? []) {
        if (tgToEc2.get(tgId)?.has(e.to)) return false
      }
    }
    if (tk === 'asg') {
      for (const tgId of albToTg.get(e.from) ?? []) {
        if (tgToAsg.get(tgId)?.has(e.to)) return false
      }
    }
    if (tk === 'ecs-cluster') {
      for (const tgId of albToTg.get(e.from) ?? []) {
        for (const svcId of tgToSvc.get(tgId) ?? []) {
          if (svcToCluster.get(svcId)?.has(e.to)) return false
        }
      }
    }
    return true
  })
}

export const EMPTY_LAYOUT: MapLayout = {
  positions: new Map(),
  width: 640,
  height: 360,
  hull: null,
}
