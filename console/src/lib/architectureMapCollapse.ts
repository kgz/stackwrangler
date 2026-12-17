import type { ArchEdge, ArchNode, ArchNodeAlert, ArchNodeKind } from './topology'

/** Kinds that must stay individual — IAM / VPC chrome / internet. */
const NEVER_COLLAPSE: ReadonlySet<ArchNodeKind> = new Set([
  'users',
  'vpc',
  'igw',
  'nat',
  'iam-role',
  'iam-user',
  'iam-allows',
])

export type SiblingStack = {
  /** Grouping key (kind|parent|prefix|edgeSig). */
  key: string
  kind: ArchNodeKind
  members: ArchNode[]
  /** Synthetic card while collapsed. */
  card: ArchNode
}

export type CollapseResult = {
  nodes: ArchNode[]
  edges: ArchEdge[]
  /** Card id → stack (only collapsed stacks). */
  stacksByCardId: Map<string, SiblingStack>
  /** Member id → stack key. */
  memberStackKey: Map<string, string>
}

/** Strip trailing twin index: `…-bkt-1` / `…-proxy-2` → stable prefix. */
export function siblingNamePrefix(label: string): string {
  const trimmed = label.trim()
  const stripped = trimmed.replace(/[-_](\d+)$/, '')
  return stripped.length > 0 ? stripped : trimmed
}

export function parentScope(node: ArchNode): string {
  if (node.vpcId) return `vpc:${node.vpcId}`
  if (node.tenant) return `tenant:${node.tenant}`
  return 'account'
}

export function stackCardId(key: string): string {
  return `stack:${key}`
}

/**
 * Edge topology fingerprint. Peers are keyed by kind + name prefix so
 * parallel twins (`bkt-1`↔`role`, `bkt-2`↔`role`) share a signature.
 * Divergent IAM Allow targets therefore refuse to collapse together.
 */
export function edgePatternSignature(
  nodeId: string,
  edges: readonly ArchEdge[],
  nodesById: ReadonlyMap<string, ArchNode>,
): string {
  const parts: string[] = []
  for (const e of edges) {
    let dir: 'out' | 'in'
    let peerId: string
    if (e.from === nodeId) {
      dir = 'out'
      peerId = e.to
    } else if (e.to === nodeId) {
      dir = 'in'
      peerId = e.from
    } else {
      continue
    }
    const peer = nodesById.get(peerId)
    const peerKey = peer
      ? `${peer.kind}:${siblingNamePrefix(peer.label)}`
      : peerId
    parts.push(`${dir}|${e.kind}|${peerKey}`)
  }
  return parts.sort().join(';')
}

export function collapseGroupKey(
  node: ArchNode,
  edgeSig: string,
): string | null {
  if (NEVER_COLLAPSE.has(node.kind)) return null
  const prefix = siblingNamePrefix(node.label)
  return `${node.kind}|${parentScope(node)}|${prefix}|${edgeSig}`
}

function rollupAlerts(members: ArchNode[]): ArchNodeAlert[] {
  const out: ArchNodeAlert[] = []
  const seen = new Set<string>()
  for (const m of members) {
    for (const a of m.alerts ?? []) {
      const k = a.id || `${a.source}:${a.checkId ?? a.title}:${a.nodeId}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push(a)
    }
  }
  return out
}

function buildCard(key: string, members: ArchNode[]): ArchNode {
  const sorted = [...members].sort((a, b) => a.id.localeCompare(b.id))
  const head = sorted[0]
  if (!head) {
    throw new Error(`empty sibling stack for ${key}`)
  }
  const n = sorted.length
  const prefix = siblingNamePrefix(head.label)
  const alerts = rollupAlerts(sorted)
  return {
    ...head,
    id: stackCardId(key),
    label: prefix,
    alerts: alerts.length > 0 ? alerts : undefined,
    meta: [
      ...head.meta.filter((m) => m.label !== 'Stack'),
      { label: 'Stack', value: `×${n} identical siblings` },
      {
        label: 'Members',
        value: sorted.map((m) => m.label).join(', '),
      },
    ],
    href: undefined,
  }
}

function remapEdgesForStacks(
  edges: readonly ArchEdge[],
  memberToCard: ReadonlyMap<string, string>,
): ArchEdge[] {
  const out: ArchEdge[] = []
  const seen = new Set<string>()
  for (const e of edges) {
    const from = memberToCard.get(e.from) ?? e.from
    const to = memberToCard.get(e.to) ?? e.to
    if (from === to) continue
    const id = `${e.kind}:${from}->${to}:${e.proof}`
    if (seen.has(id)) continue
    seen.add(id)
    out.push({
      ...e,
      id: e.id.startsWith('stack-edge:') ? e.id : `stack-edge:${id}`,
      from,
      to,
    })
  }
  return out
}

/**
 * Group identical siblings into one card with ×N. Expand keys restore
 * individuals. Same kind + VPC/tenant parent + edge pattern (name prefix
 * is part of the key). IAM roles never collapse; divergent Allow topology
 * yields different edge signatures so those siblings stay separate.
 */
export function collapseSiblingStacks(
  nodes: readonly ArchNode[],
  edges: readonly ArchEdge[],
  expandedKeys: ReadonlySet<string> = new Set(),
): CollapseResult {
  const nodesById = new Map(nodes.map((n) => [n.id, n]))
  const groups = new Map<string, ArchNode[]>()

  for (const n of nodes) {
    const sig = edgePatternSignature(n.id, edges, nodesById)
    const key = collapseGroupKey(n, sig)
    if (!key) continue
    const list = groups.get(key) ?? []
    list.push(n)
    groups.set(key, list)
  }

  const stacksByCardId = new Map<string, SiblingStack>()
  const memberStackKey = new Map<string, string>()
  const memberToCard = new Map<string, string>()
  const replaced = new Set<string>()
  const cards: ArchNode[] = []

  for (const [key, members] of groups) {
    if (members.length < 2) continue
    for (const m of members) memberStackKey.set(m.id, key)
    if (expandedKeys.has(key)) continue
    const card = buildCard(key, members)
    const stack: SiblingStack = { key, kind: card.kind, members, card }
    stacksByCardId.set(card.id, stack)
    cards.push(card)
    for (const m of members) {
      replaced.add(m.id)
      memberToCard.set(m.id, card.id)
    }
  }

  const drawNodes = [
    ...nodes.filter((n) => !replaced.has(n.id)),
    ...cards,
  ]
  const drawEdges = remapEdgesForStacks(edges, memberToCard)

  return {
    nodes: drawNodes,
    edges: drawEdges,
    stacksByCardId,
    memberStackKey,
  }
}

export function stackSizeForNode(
  nodeId: string,
  stacksByCardId: ReadonlyMap<string, SiblingStack>,
): number | undefined {
  const stack = stacksByCardId.get(nodeId)
  return stack && stack.members.length > 1 ? stack.members.length : undefined
}

export type StackClickAction = { type: 'expand'; key: string } | { type: 'pick' }

/**
 * Clicking a ×N card expands it, except in Trace Path where the card itself
 * is a valid A/B endpoint (it stands in for its identical siblings).
 */
export function stackClickAction(
  nodeId: string,
  stacksByCardId: ReadonlyMap<string, SiblingStack>,
  tracePathMode: boolean,
): StackClickAction {
  const stack = stacksByCardId.get(nodeId)
  if (!stack || tracePathMode) return { type: 'pick' }
  return { type: 'expand', key: stack.key }
}

export function expandStack(
  keys: ReadonlySet<string>,
  key: string,
): Set<string> {
  return new Set(keys).add(key)
}

export function collapseStack(
  keys: ReadonlySet<string>,
  key: string,
): Set<string> {
  const next = new Set(keys)
  next.delete(key)
  return next
}

/** Stack key of a member that is currently expanded (so it can be re-collapsed). */
export function expandedStackKeyForNode(
  nodeId: string,
  memberStackKey: ReadonlyMap<string, string>,
  expandedKeys: ReadonlySet<string>,
): string | null {
  const key = memberStackKey.get(nodeId)
  return key !== undefined && expandedKeys.has(key) ? key : null
}

/** Nodes plus collapsed ×N cards, so edges remapped onto a card still resolve. */
export function withStackCards(
  nodes: readonly ArchNode[],
  stacksByCardId: ReadonlyMap<string, SiblingStack>,
): ArchNode[] {
  return [...nodes, ...[...stacksByCardId.values()].map((s) => s.card)]
}
