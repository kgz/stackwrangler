import type {
  ArchEdge,
  ArchNode,
  ArchNodeAlert,
  ArchNodeKind,
} from './topology'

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

/** Same-host ALB hairpin vs NLB client-IP loopback (#922). */
export type HairpinKind = 'alb-same-host' | 'nlb-preserve-client-ip'

export type HairpinColocation = 'same-host' | 'same-eni' | 'lab' | 'graph'

export type HairpinRisk = {
  kind: HairpinKind
  clientId: string
  loadBalancerId: string
  blockReason: string
  colocation: HairpinColocation
}

export const ALB_HAIRPIN_REASON = 'BLOCKED: ALB hairpin'
export const NLB_LOOPBACK_REASON = 'BLOCKED: NLB preserve_client_ip loopback'

export type TracePathOpts = {
  sourceId: string
  destId: string
  protocol?: TraceProtocol
  port?: number | null
  /**
   * When the walk returns to a same-host / same-ENI target via this LB
   * (or TG under it), stamp the risk's blockReason.
   */
  hairpin?: HairpinRisk | null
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

function metaValue(node: ArchNode | undefined, label: string): string | null {
  if (!node) return null
  const row = node.meta.find((m) => m.label === label)
  return row?.value ?? null
}

function metaHas(
  node: ArchNode | undefined,
  label: string,
  value: string,
): boolean {
  const v = metaValue(node, label)
  return v !== null && v.toLowerCase() === value.toLowerCase()
}

function isNetworkLoadBalancer(node: ArchNode | undefined): boolean {
  if (!node || !isLoadBalancer(node.kind)) return false
  const type = (metaValue(node, 'Type') ?? '').toLowerCase()
  const name = (metaValue(node, 'Name') ?? node.label).toLowerCase()
  return (
    type.includes('network') ||
    name.includes('nlb') ||
    metaHas(node, 'Lab', 'nlb-preserve-client-ip') ||
    metaHas(node, 'Lab', 'trace-path-nlb-loopback')
  )
}

function preservesClientIp(node: ArchNode | undefined): boolean {
  if (!node) return false
  const raw = (
    metaValue(node, 'Preserve client IP') ??
    metaValue(node, 'preserve_client_ip') ??
    ''
  ).toLowerCase()
  if (raw === 'true' || raw === 'yes' || raw === '1' || raw === 'enabled') {
    return true
  }
  if (raw === 'false' || raw === 'no' || raw === '0' || raw === 'disabled') {
    return false
  }
  // AWS default for instance/ip NLB targets is on; lab tags imply the sad path.
  if (
    metaHas(node, 'Lab', 'nlb-preserve-client-ip') ||
    metaHas(node, 'Lab', 'trace-path-nlb-loopback')
  ) {
    return true
  }
  return isNetworkLoadBalancer(node)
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
      reason: `TG / target registration · ${proto}`,
    }
  }
  return {
    status: 'ok',
    reason: `Proven ${edge.kind} · ${edge.proof}`,
  }
}

function colocationOf(
  a: ArchNode | undefined,
  b: ArchNode | undefined,
): HairpinColocation | null {
  if (!a || !b) return null
  const eniA = metaValue(a, 'ENI') ?? metaValue(a, 'Network interface')
  const eniB = metaValue(b, 'ENI') ?? metaValue(b, 'Network interface')
  if (eniA && eniB && eniA === eniB) return 'same-eni'
  const hostA = metaValue(a, 'Same host') ?? metaValue(a, 'Host')
  const hostB = metaValue(b, 'Same host') ?? metaValue(b, 'Host')
  if (hostA && hostB && hostA === hostB) return 'same-host'
  if (
    metaHas(a, 'Same host', 'yes') ||
    metaHas(b, 'Same host', 'yes') ||
    metaHas(a, 'Lab', 'trace-path-hairpin') ||
    metaHas(b, 'Lab', 'trace-path-hairpin') ||
    metaHas(a, 'Lab', 'nlb-preserve-client-ip') ||
    metaHas(b, 'Lab', 'nlb-preserve-client-ip') ||
    metaHas(a, 'Lab', 'trace-path-nlb-loopback') ||
    metaHas(b, 'Lab', 'trace-path-nlb-loopback')
  ) {
    return 'lab'
  }
  return null
}

function isReturnTowardTarget(
  edge: ArchEdge,
  from: ArchNode | undefined,
  hairpin: HairpinRisk,
): boolean {
  if (edge.to !== hairpin.clientId) return false
  if (edge.from === hairpin.loadBalancerId) return true
  if (isLoadBalancer(from?.kind)) return true
  if (from?.kind === 'target-group') return true
  return edge.proof.toLowerCase().includes('hairpin')
}

function hairpinBlockReason(
  edge: ArchEdge,
  from: ArchNode | undefined,
  toId: string,
  sourceId: string,
  hairpin: HairpinRisk | null | undefined,
  nodes: readonly ArchNode[],
): string | null {
  if (!hairpin) return null
  const to = nodeById(nodes, toId)
  const fromIsLbPath =
    edge.from === hairpin.loadBalancerId ||
    isLoadBalancer(from?.kind) ||
    from?.kind === 'target-group'
  if (!fromIsLbPath) return null

  if (isReturnTowardTarget(edge, from, hairpin)) {
    return hairpin.blockReason
  }

  // Peer → VIP → colocated sibling on same host/ENI (NLB loopback class).
  if (
    toId !== sourceId &&
    isCompute(to?.kind) &&
    colocationOf(nodeById(nodes, sourceId), to)
  ) {
    return hairpin.blockReason
  }
  return null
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

  // Same-node pick (A=B): vacuous unless a hairpin risk asks for client→LB→client.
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
    const blockedReason = hairpinBlockReason(
      edge,
      from,
      edge.to,
      sourceId,
      hairpin,
      nodes,
    )
    const evaled = evaluateEdgeHop(edge, from, to, protocol, port)
    const status: TraceHopStatus = blockedReason ? 'blocked' : evaled.status
    hops.push({
      index: index++,
      nodeId: edge.to,
      label: hopLabel(to, edge.to),
      kind: hopKind(to),
      status,
      reason: blockedReason ?? evaled.reason,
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
        (m.value === 'trace-path-hairpin' ||
          m.value === 'alb-hairpin' ||
          m.value === 'nlb-preserve-client-ip' ||
          m.value === 'trace-path-nlb-loopback')) ||
      (m.label === 'Name' &&
        (m.value.includes('sw-trace-hairpin') ||
          m.value.includes('sw-trace-nlb'))),
  )
}

function lbTargets(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  lbId: string,
): string[] {
  const targets = new Set<string>()
  const tgs = new Set<string>()
  for (const e of edges) {
    if (e.kind !== 'traffic') continue
    if (e.from === lbId) {
      const to = nodeById(nodes, e.to)
      if (to?.kind === 'target-group') tgs.add(e.to)
      if (isCompute(to?.kind)) targets.add(e.to)
    }
  }
  for (const e of edges) {
    if (e.kind !== 'traffic') continue
    if (!tgs.has(e.from)) continue
    if (isCompute(nodeById(nodes, e.to)?.kind)) targets.add(e.to)
  }
  return [...targets]
}

function clientsCallingLb(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  lbId: string,
): string[] {
  const clients = new Set<string>()
  for (const e of edges) {
    if (e.kind !== 'traffic') continue
    if (e.to !== lbId) continue
    if (isCompute(nodeById(nodes, e.from)?.kind)) clients.add(e.from)
  }
  return [...clients]
}

function classifyLbRisk(
  lb: ArchNode,
  clientId: string,
  colocation: HairpinColocation,
): HairpinRisk {
  if (isNetworkLoadBalancer(lb) && preservesClientIp(lb)) {
    return {
      kind: 'nlb-preserve-client-ip',
      clientId,
      loadBalancerId: lb.id,
      blockReason: NLB_LOOPBACK_REASON,
      colocation,
    }
  }
  return {
    kind: 'alb-same-host',
    clientId,
    loadBalancerId: lb.id,
    blockReason: ALB_HAIRPIN_REASON,
    colocation,
  }
}

/**
 * Graph check: same-host / same-ENI client↔LB↔target shapes, plus lab tags.
 * Covers ALB hairpin and NLB preserve_client_ip loopback (#922).
 */
export function detectHairpinRisks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): HairpinRisk[] {
  const risks: HairpinRisk[] = []
  const seen = new Set<string>()
  const push = (risk: HairpinRisk) => {
    const key = `${risk.kind}|${risk.clientId}|${risk.loadBalancerId}`
    if (seen.has(key)) return
    seen.add(key)
    risks.push(risk)
  }

  const lbs = nodes.filter((n) => isLoadBalancer(n.kind))
  for (const lb of lbs) {
    const targets = lbTargets(nodes, edges, lb.id)
    const clients = clientsCallingLb(nodes, edges, lb.id)
    const tagged = isHairpinLabMeta(lb)

    for (const clientId of clients) {
      const client = nodeById(nodes, clientId)
      for (const targetId of targets) {
        const target = nodeById(nodes, targetId)
        if (clientId === targetId) {
          push(
            classifyLbRisk(
              lb,
              clientId,
              colocationOf(client, target) ?? (tagged ? 'lab' : 'graph'),
            ),
          )
          continue
        }
        const colo = colocationOf(client, target)
        if (colo) {
          // Peer hairpin: source and registered target share host/ENI.
          push(classifyLbRisk(lb, targetId, colo))
        }
      }
    }

    // Lab-tagged LB: pair any Lab-tagged compute (seed may lack TG edges yet).
    if (tagged) {
      const taggedClients = nodes.filter(
        (n) => isCompute(n.kind) && isHairpinLabMeta(n),
      )
      for (const c of taggedClients) {
        push(classifyLbRisk(lb, c.id, 'lab'))
      }
    }
  }

  // Seed tags the instance; pair with lab-tagged LB or a proven traffic join.
  const taggedCompute = nodes.filter(
    (n) => isCompute(n.kind) && isHairpinLabMeta(n),
  )
  const taggedLbs = nodes.filter(
    (n) => isLoadBalancer(n.kind) && isHairpinLabMeta(n),
  )
  for (const client of taggedCompute) {
    if (risks.some((r) => r.clientId === client.id)) continue
    for (const lb of taggedLbs) {
      push(classifyLbRisk(lb, client.id, 'lab'))
    }
    for (const e of edges) {
      if (e.kind !== 'traffic') continue
      let lb: ArchNode | undefined
      if (e.from === client.id && isLoadBalancer(nodeById(nodes, e.to)?.kind)) {
        lb = nodeById(nodes, e.to)
      } else if (
        e.to === client.id &&
        isLoadBalancer(nodeById(nodes, e.from)?.kind)
      ) {
        lb = nodeById(nodes, e.from)
      }
      if (lb) push(classifyLbRisk(lb, client.id, 'lab'))
    }
  }

  for (const e of edges) {
    if (!e.proof.toLowerCase().includes('hairpin')) continue
    const from = nodeById(nodes, e.from)
    const to = nodeById(nodes, e.to)
    if (isCompute(from?.kind) && isLoadBalancer(to?.kind) && to) {
      push(classifyLbRisk(to, e.from, 'graph'))
    }
    if (isLoadBalancer(from?.kind) && isCompute(to?.kind) && from) {
      push(classifyLbRisk(from, e.to, 'graph'))
    }
  }

  return risks
}

/** Prefer risk matching Trace Path A/B picks. */
export function pickHairpinRisk(
  risks: readonly HairpinRisk[],
  sourceId: string | null,
  destId: string | null,
): HairpinRisk | null {
  if (risks.length === 0) return null
  if (sourceId) {
    const hit = risks.find(
      (r) =>
        r.clientId === sourceId ||
        r.loadBalancerId === sourceId ||
        (destId !== null && r.clientId === destId),
    )
    if (hit) return hit
  }
  return risks[0] ?? null
}

/** Detect hairpin lab tags / graph shape on live topology (seed hook). */
export function detectHairpinLabHook(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): HairpinRisk | null {
  return pickHairpinRisk(detectHairpinRisks(nodes, edges), null, null)
}

/** Optional static finding badges for hairpin-prone nodes (#922). */
export function hairpinAlertsFromRisks(
  risks: readonly HairpinRisk[],
): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  for (const r of risks) {
    const title =
      r.kind === 'nlb-preserve-client-ip'
        ? 'NLB preserve_client_ip loopback'
        : 'ALB same-host hairpin'
    const detail =
      r.kind === 'nlb-preserve-client-ip'
        ? `Same-host/ENI path via NLB with client-IP preservation (${r.colocation}) — Trace Path stamps ${NLB_LOOPBACK_REASON}.`
        : `Client is also a registered target of the ALB (${r.colocation}) — Trace Path stamps ${ALB_HAIRPIN_REASON}.`
    out.push({
      id: `gap:hairpin:${r.kind}:${r.clientId}:${r.loadBalancerId}`,
      source: 'gap',
      severity: 'high',
      title,
      detail,
      checkId:
        r.kind === 'nlb-preserve-client-ip'
          ? 'reachability.nlb_preserve_client_ip'
          : 'reachability.alb_hairpin',
      nodeId: r.clientId,
    })
    out.push({
      id: `gap:hairpin-lb:${r.kind}:${r.loadBalancerId}:${r.clientId}`,
      source: 'gap',
      severity: 'high',
      title,
      detail,
      checkId:
        r.kind === 'nlb-preserve-client-ip'
          ? 'reachability.nlb_preserve_client_ip'
          : 'reachability.alb_hairpin',
      nodeId: r.loadBalancerId,
    })
  }
  return out
}

/** Merge hairpin static badges onto topology nodes. */
export function applyHairpinAlerts(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
): ArchNode[] {
  const alerts = hairpinAlertsFromRisks(detectHairpinRisks(nodes, edges))
  if (alerts.length === 0) return [...nodes]
  const byNode = new Map<string, ArchNodeAlert[]>()
  for (const a of alerts) {
    const list = byNode.get(a.nodeId) ?? []
    list.push(a)
    byNode.set(a.nodeId, list)
  }
  return nodes.map((n) => {
    const extra = byNode.get(n.id)
    if (!extra || extra.length === 0) return n
    return { ...n, alerts: [...(n.alerts ?? []), ...extra] }
  })
}

function baseNode(
  partial: Pick<ArchNode, 'id' | 'kind' | 'layer' | 'label'> &
    Partial<ArchNode>,
): ArchNode {
  return { meta: [], band: 'app', ...partial }
}

/** Fixture nodes/edges for the seedable ALB same-host hairpin lab. */
export function hairpinLabFixture(): {
  nodes: ArchNode[]
  edges: ArchEdge[]
  hairpin: HairpinRisk
} {
  const clientId = 'ec2:i-hairpin-client'
  const lbId =
    'alb:arn:aws:elasticloadbalancing:local:1:loadbalancer/app/hairpin-alb/1'
  const tgId =
    'tg:arn:aws:elasticloadbalancing:local:1:targetgroup/hairpin-tg/1'
  const nodes: ArchNode[] = [
    baseNode({
      id: clientId,
      kind: 'ec2',
      layer: 'compute',
      label: 'hairpin-client',
      band: 'app',
      meta: [
        { label: 'Type', value: 'EC2' },
        { label: 'Lab', value: 'trace-path-hairpin' },
        { label: 'Same host', value: 'host-hairpin-1' },
        { label: 'ENI', value: 'eni-hairpin-shared' },
      ],
    }),
    baseNode({
      id: lbId,
      kind: 'alb',
      layer: 'networking',
      label: 'hairpin-alb',
      band: 'public',
      meta: [
        { label: 'Type', value: 'application load balancer' },
        { label: 'Lab', value: 'trace-path-hairpin' },
        { label: 'Name', value: 'sw-trace-hairpin-alb' },
      ],
    }),
    baseNode({
      id: tgId,
      kind: 'target-group',
      layer: 'networking',
      label: 'hairpin-tg',
      band: 'public',
      meta: [{ label: 'Type', value: 'Target group' }],
    }),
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
    hairpin: {
      kind: 'alb-same-host',
      clientId,
      loadBalancerId: lbId,
      blockReason: ALB_HAIRPIN_REASON,
      colocation: 'same-eni',
    },
  }
}

/** Fixture for NLB preserve_client_ip same-host loopback (#922). */
export function nlbPreserveClientIpFixture(): {
  nodes: ArchNode[]
  edges: ArchEdge[]
  hairpin: HairpinRisk
} {
  const clientId = 'ec2:i-nlb-loop-client'
  const peerId = 'ec2:i-nlb-loop-peer'
  const lbId =
    'alb:arn:aws:elasticloadbalancing:local:1:loadbalancer/net/sw-trace-nlb/1'
  const tgId =
    'tg:arn:aws:elasticloadbalancing:local:1:targetgroup/sw-trace-nlb-tg/1'
  const nodes: ArchNode[] = [
    baseNode({
      id: clientId,
      kind: 'ec2',
      layer: 'compute',
      label: 'nlb-loop-client',
      band: 'app',
      meta: [
        { label: 'Type', value: 'EC2' },
        { label: 'Lab', value: 'nlb-preserve-client-ip' },
        { label: 'Same host', value: 'host-nlb-1' },
        { label: 'ENI', value: 'eni-nlb-shared' },
      ],
    }),
    baseNode({
      id: peerId,
      kind: 'ec2',
      layer: 'compute',
      label: 'nlb-loop-peer',
      band: 'app',
      meta: [
        { label: 'Type', value: 'EC2' },
        { label: 'Lab', value: 'nlb-preserve-client-ip' },
        { label: 'Same host', value: 'host-nlb-1' },
        { label: 'ENI', value: 'eni-nlb-shared' },
      ],
    }),
    baseNode({
      id: lbId,
      kind: 'alb',
      layer: 'networking',
      label: 'sw-trace-nlb',
      band: 'public',
      meta: [
        { label: 'Type', value: 'network load balancer' },
        { label: 'Lab', value: 'nlb-preserve-client-ip' },
        { label: 'Name', value: 'sw-trace-nlb' },
        { label: 'Preserve client IP', value: 'true' },
      ],
    }),
    baseNode({
      id: tgId,
      kind: 'target-group',
      layer: 'networking',
      label: 'sw-trace-nlb-tg',
      band: 'public',
      meta: [
        { label: 'Type', value: 'Target group' },
        { label: 'Preserve client IP', value: 'true' },
      ],
    }),
  ]
  const edges: ArchEdge[] = [
    {
      id: 'traffic:nlb-client>nlb',
      from: clientId,
      to: lbId,
      kind: 'traffic',
      proof: 'Peer calls NLB VIP (preserve_client_ip lab)',
    },
    {
      id: 'traffic:nlb>tg',
      from: lbId,
      to: tgId,
      kind: 'traffic',
      proof: 'Listener forward → sw-trace-nlb-tg',
    },
    {
      id: 'traffic:tg>peer',
      from: tgId,
      to: peerId,
      kind: 'traffic',
      proof: 'NLB TG registers peer (same-host preserve_client_ip loopback)',
    },
  ]
  return {
    nodes,
    edges,
    hairpin: {
      kind: 'nlb-preserve-client-ip',
      clientId: peerId,
      loadBalancerId: lbId,
      blockReason: NLB_LOOPBACK_REASON,
      colocation: 'same-eni',
    },
  }
}
