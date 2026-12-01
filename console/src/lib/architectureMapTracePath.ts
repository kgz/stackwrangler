import type { ArchEdge, ArchNode, ArchNodeKind } from './topology'

export type TraceProtocol = 'TCP' | 'UDP'

export type TraceHopStatus = 'ok' | 'blocked' | 'pending'

export type TraceHop = {
  index: number
  nodeId: string
  label: string
  kind: ArchNodeKind | 'check'
  status: TraceHopStatus
  /** Short reason shown on canvas badge + drawer card */
  reason: string
  edgeId?: string
}

export type TracePathResult = {
  sourceId: string
  destId: string
  protocol: TraceProtocol
  port: number | null
  reachable: boolean
  hops: TraceHop[]
  pathNodeIds: Set<string>
  pathEdgeIds: Set<string>
  blockedHop: TraceHop | null
}

export type TracePathOpts = {
  sourceId: string
  destId: string
  protocol?: TraceProtocol
  port?: number | null
  /**
   * Lab / fixture hook — when the walk returns to `clientId` via
   * `loadBalancerId`, stamp BLOCKED: ALB hairpin. Deep fidelity is #922.
   */
  hairpin?: {
    clientId: string
    loadBalancerId: string
  }
}

const WALK_KINDS = new Set<ArchEdge['kind']>(['attach', 'route', 'traffic'])

function nodeById(
  nodes: readonly ArchNode[],
  id: string,
): ArchNode | undefined {
  return nodes.find((n) => n.id === id)
}

function hopLabel(node: ArchNode | undefined, id: string): string {
  return node?.label ?? id
}

function hopKind(node: ArchNode | undefined): ArchNodeKind | 'check' {
  return node?.kind ?? 'check'
}

function edgeRank(kind: ArchEdge['kind']): number {
  switch (kind) {
    case 'traffic':
      return 0
    case 'route':
      return 1
    case 'attach':
      return 2
    default:
      return 9
  }
}

function isLoadBalancer(kind: ArchNodeKind | undefined): boolean {
  return kind === 'alb'
}

function isCompute(kind: ArchNodeKind | undefined): boolean {
  return (
    kind === 'ec2' ||
    kind === 'ecs-cluster' ||
    kind === 'ecs-service' ||
    kind === 'lambda' ||
    kind === 'asg'
  )
}

function portSuffix(protocol: TraceProtocol, port: number | null): string {
  if (port === null || port === undefined) return protocol
  return `${protocol}/${port}`
}

type Adj = Map<string, ArchEdge[]>

function buildWalkGraph(edges: readonly ArchEdge[]): Adj {
  const adj: Adj = new Map()
  const push = (from: string, edge: ArchEdge) => {
    const list = adj.get(from) ?? []
    list.push(edge)
    adj.set(from, list)
  }
  for (const e of edges) {
    if (!WALK_KINDS.has(e.kind)) continue
    push(e.from, e)
    if (e.kind === 'attach') {
      push(e.to, {
        ...e,
        id: `${e.id}~rev`,
        from: e.to,
        to: e.from,
      })
    }
  }
  for (const [, list] of adj) {
    list.sort(
      (a, b) =>
        edgeRank(a.kind) - edgeRank(b.kind) || a.id.localeCompare(b.id),
    )
  }
  return adj
}

/** Deterministic shortest hop walk (BFS). Tie-break: edge rank, then edge id. */
function findEdgePath(
  adj: Adj,
  sourceId: string,
  destId: string,
): ArchEdge[] | null {
  if (sourceId === destId) return []
  const prev = new Map<string, { via: ArchEdge; from: string }>()
  const seen = new Set<string>([sourceId])
  const queue = [sourceId]
  while (queue.length > 0) {
    const cur = queue.shift()
    if (!cur) break
    for (const edge of adj.get(cur) ?? []) {
      if (seen.has(edge.to)) continue
      seen.add(edge.to)
      prev.set(edge.to, { via: edge, from: cur })
      if (edge.to === destId) {
        const path: ArchEdge[] = []
        let at = destId
        while (at !== sourceId) {
          const step = prev.get(at)
          if (!step) return null
          path.push(step.via)
          at = step.from
        }
        path.reverse()
        return path
      }
      queue.push(edge.to)
    }
  }
  return null
}

function realEdgeId(id: string): string {
  return id.endsWith('~rev') ? id.slice(0, -4) : id
}

function evaluateEdgeHop(
  edge: ArchEdge,
  from: ArchNode | undefined,
  to: ArchNode | undefined,
  protocol: TraceProtocol,
  port: number | null,
): { status: TraceHopStatus; reason: string } {
  const proto = portSuffix(protocol, port)
  if (isLoadBalancer(from?.kind) && isCompute(to?.kind)) {
    return {
      status: 'ok',
      reason: `TG / target registration · ${proto}`,
    }
  }
  if (isCompute(from?.kind) && isLoadBalancer(to?.kind)) {
    return {
      status: 'ok',
      reason: `SG egress → LB listener · ${proto}`,
    }
  }
  if (edge.kind === 'route') {
    return { status: 'ok', reason: `Route / NACL forward · ${edge.proof}` }
  }
  if (edge.kind === 'attach') {
    return { status: 'ok', reason: `Attachment · ${edge.proof}` }
  }
  if (to?.kind === 'target-group') {
    return { status: 'ok', reason: `LB → TG · ${proto}` }
  }
  if (from?.kind === 'target-group') {
    return {
      status: 'ok',
      reason: `TG → target ingress SG · ${proto}`,
    }
  }
  return { status: 'ok', reason: `${edge.kind} · ${edge.proof}` }
}

function isHairpinReturn(
  edge: ArchEdge,
  from: ArchNode | undefined,
  hairpin: TracePathOpts['hairpin'] | undefined,
): boolean {
  if (!hairpin) return false
  if (edge.to !== hairpin.clientId) return false
  if (edge.from === hairpin.loadBalancerId) return true
  if (isLoadBalancer(from?.kind)) return true
  // TG → same client after ALB is the classic same-host hairpin shape
  if (from?.kind === 'target-group') return true
  return edge.proof.toLowerCase().includes('hairpin')
}

/**
 * Trace Path over LocalEmu graph metadata already on the architecture map.
 * Does not call real-AWS Network Insights.
 */
export function traceArchitecturePath(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  opts: TracePathOpts,
): TracePathResult {
  const protocol = opts.protocol ?? 'TCP'
  const port = opts.port ?? null
  const { sourceId, destId, hairpin } = opts

  const base = {
    sourceId,
    destId,
    protocol,
    port,
  }

  if (!sourceId || !destId) {
    return {
      ...base,
      reachable: false,
      hops: [],
      pathNodeIds: new Set(),
      pathEdgeIds: new Set(),
      blockedHop: null,
    }
  }

  const adj = buildWalkGraph(edges)
  let path: ArchEdge[] | null = null

  // Same-node pick (A=B): vacuous unless a hairpin lab asks for client→LB→client.
  if (sourceId === destId && hairpin && sourceId === hairpin.clientId) {
    const toLb = findEdgePath(adj, sourceId, hairpin.loadBalancerId)
    const fromLb = findEdgePath(adj, hairpin.loadBalancerId, sourceId)
    if (toLb && fromLb) {
      path = [...toLb, ...fromLb]
    } else {
      path = null
    }
  } else if (sourceId === destId) {
    path = []
  } else {
    path = findEdgePath(adj, sourceId, destId)
  }

  if (path === null) {
    const src = nodeById(nodes, sourceId)
    const dst = nodeById(nodes, destId)
    const hops: TraceHop[] = [
      {
        index: 1,
        nodeId: sourceId,
        label: hopLabel(src, sourceId),
        kind: hopKind(src),
        status: 'ok',
        reason: `Source · ${portSuffix(protocol, port)}`,
      },
      {
        index: 2,
        nodeId: destId,
        label: hopLabel(dst, destId),
        kind: hopKind(dst),
        status: 'blocked',
        reason: 'BLOCKED: no proven route in topology',
      },
    ]
    return {
      ...base,
      reachable: false,
      hops,
      pathNodeIds: new Set([sourceId, destId]),
      pathEdgeIds: new Set(),
      blockedHop: hops[1] ?? null,
    }
  }

  const hops: TraceHop[] = []
  let index = 1
  const src = nodeById(nodes, sourceId)
  hops.push({
    index: index++,
    nodeId: sourceId,
    label: hopLabel(src, sourceId),
    kind: hopKind(src),
    status: 'ok',
    reason: `Source · ${portSuffix(protocol, port)}`,
  })

  for (const edge of path) {
    const from = nodeById(nodes, edge.from)
    const to = nodeById(nodes, edge.to)
    const hairpinBlocked = isHairpinReturn(edge, from, hairpin)
    const evaled = evaluateEdgeHop(edge, from, to, protocol, port)
    const status: TraceHopStatus = hairpinBlocked ? 'blocked' : evaled.status
    hops.push({
      index: index++,
      nodeId: edge.to,
      label: hopLabel(to, edge.to),
      kind: hopKind(to),
      status,
      reason: hairpinBlocked ? 'BLOCKED: ALB hairpin' : evaled.reason,
      edgeId: realEdgeId(edge.id),
    })
    if (status === 'blocked') break
  }

  const blockedHop = hops.find((h) => h.status === 'blocked') ?? null
  return {
    ...base,
    reachable: !blockedHop,
    hops,
    pathNodeIds: new Set(hops.map((h) => h.nodeId)),
    pathEdgeIds: new Set(
      hops.map((h) => h.edgeId).filter((id): id is string => Boolean(id)),
    ),
    blockedHop,
  }
}

function isHairpinLabMeta(node: ArchNode): boolean {
  return node.meta.some(
    (m) =>
      (m.label === 'Lab' &&
        (m.value === 'trace-path-hairpin' || m.value === 'alb-hairpin')) ||
      (m.label === 'Name' && m.value.includes('sw-trace-hairpin')),
  )
}

/** Detect hairpin lab tags on live topology (seed hook). */
export function detectHairpinLabHook(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): { clientId: string; loadBalancerId: string } | null {
  const tagged = nodes.filter(isHairpinLabMeta)
  const client = tagged.find((n) => isCompute(n.kind))
  let lb = tagged.find((n) => isLoadBalancer(n.kind))
  if (client && !lb) {
    // Seed tags the instance; pair with any ALB that has a proven traffic join.
    for (const e of edges) {
      if (e.kind !== 'traffic') continue
      if (e.from === client.id && isLoadBalancer(nodeById(nodes, e.to)?.kind)) {
        lb = nodeById(nodes, e.to)
        break
      }
      if (e.to === client.id && isLoadBalancer(nodeById(nodes, e.from)?.kind)) {
        lb = nodeById(nodes, e.from)
        break
      }
    }
  }
  if (client && lb) {
    return { clientId: client.id, loadBalancerId: lb.id }
  }
  for (const e of edges) {
    if (!e.proof.toLowerCase().includes('hairpin')) continue
    const from = nodeById(nodes, e.from)
    const to = nodeById(nodes, e.to)
    if (isCompute(from?.kind) && isLoadBalancer(to?.kind)) {
      return { clientId: e.from, loadBalancerId: e.to }
    }
    if (isLoadBalancer(from?.kind) && isCompute(to?.kind)) {
      return { clientId: e.to, loadBalancerId: e.from }
    }
  }
  return null
}

/** Fixture nodes/edges for the seedable ALB hairpin lab (#921 stub). */
export function hairpinLabFixture(): {
  nodes: ArchNode[]
  edges: ArchEdge[]
  hairpin: { clientId: string; loadBalancerId: string }
} {
  const clientId = 'ec2:i-hairpin-client'
  const lbId =
    'alb:arn:aws:elasticloadbalancing:local:1:loadbalancer/app/hairpin-alb/1'
  const tgId =
    'tg:arn:aws:elasticloadbalancing:local:1:targetgroup/hairpin-tg/1'
  const nodes: ArchNode[] = [
    {
      id: clientId,
      kind: 'ec2',
      layer: 'compute',
      label: 'hairpin-client',
      band: 'app',
      meta: [
        { label: 'Type', value: 'EC2' },
        { label: 'Lab', value: 'trace-path-hairpin' },
      ],
    },
    {
      id: lbId,
      kind: 'alb',
      layer: 'networking',
      label: 'hairpin-alb',
      band: 'public',
      meta: [
        { label: 'Type', value: 'ALB' },
        { label: 'Lab', value: 'trace-path-hairpin' },
      ],
    },
    {
      id: tgId,
      kind: 'target-group',
      layer: 'networking',
      label: 'hairpin-tg',
      band: 'public',
      meta: [{ label: 'Type', value: 'Target group' }],
    },
  ]
  const edges: ArchEdge[] = [
    {
      id: 'traffic:hairpin-client>alb',
      from: clientId,
      to: lbId,
      kind: 'traffic',
      proof: 'Client calls ALB DNS (lab)',
    },
    {
      id: 'traffic:alb>tg',
      from: lbId,
      to: tgId,
      kind: 'traffic',
      proof: 'Listener forward → hairpin-tg',
    },
    {
      id: 'traffic:tg>client',
      from: tgId,
      to: clientId,
      kind: 'traffic',
      proof: 'Target group registers hairpin-client (same-host hairpin)',
    },
  ]
  return {
    nodes,
    edges,
    hairpin: { clientId, loadBalancerId: lbId },
  }
}
