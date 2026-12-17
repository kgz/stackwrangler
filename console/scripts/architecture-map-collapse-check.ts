/**
 * Pure unit for bin/architecture-map-collapse-smoke.sh — sibling ×N stacks (#917).
 * Synthetic mega-org twins (bkt / q / proxy); no LocalEmu.
 */
import {
  collapseSiblingStacks,
  collapseStack,
  edgePatternSignature,
  expandStack,
  expandedStackKeyForNode,
  siblingNamePrefix,
  stackCardId,
  stackClickAction,
  stackSizeForNode,
  withStackCards,
} from '../src/lib/architectureMapCollapse.ts'
import { traceArchitecturePath } from '../src/lib/architectureMapTracePath.ts'
import type { ArchEdge, ArchNode, ArchNodeAlert } from '../src/lib/topology.ts'

function n(
  id: string,
  kind: ArchNode['kind'],
  label: string,
  extra: Partial<ArchNode> = {},
): ArchNode {
  return {
    id,
    kind,
    layer:
      kind === 's3' || kind === 'users'
        ? 'edge'
        : kind === 'sqs'
          ? 'messaging'
          : kind === 'ec2'
            ? 'compute'
            : kind === 'iam-role'
              ? 'identity'
              : 'data',
    label,
    meta: [],
    ...extra,
  }
}

function e(
  id: string,
  from: string,
  to: string,
  kind: ArchEdge['kind'],
  proof: string,
): ArchEdge {
  return { id, from, to, kind, proof }
}

function alert(id: string, nodeId: string, title: string): ArchNodeAlert {
  return {
    id,
    source: 'prowler',
    severity: 'high',
    title,
    detail: title,
    checkId: id,
    nodeId,
  }
}

const vpc = 'vpc-mega-0'
const tenant = 'bu-0'

const nodes: ArchNode[] = [
  n('users', 'users', 'Internet'),
  n('s3:bkt-1', 's3', 'mega-org-0-bkt-1', {
    tenant,
    alerts: [alert('s3-public-1', 's3:bkt-1', 'bucket public')],
  }),
  n('s3:bkt-2', 's3', 'mega-org-0-bkt-2', {
    tenant,
    alerts: [alert('s3-public-2', 's3:bkt-2', 'bucket public')],
  }),
  n('sqs:q-1', 'sqs', 'mega-org-0-q-1', { tenant }),
  n('sqs:q-2', 'sqs', 'mega-org-0-q-2', { tenant }),
  n('ec2:proxy-1', 'ec2', 'mega-org-0-proxy-1', { vpcId: vpc, tenant }),
  n('ec2:proxy-2', 'ec2', 'mega-org-0-proxy-2', { vpcId: vpc, tenant }),
  // Divergent IAM Allow target — must NOT collapse with a twin that only hits S3.
  n('role:a', 'iam-role', 'mega-org-0-task-role-1', { tenant }),
  n('role:b', 'iam-role', 'mega-org-0-task-role-2', { tenant }),
  n('s3:lonely', 's3', 'mega-org-0-uploads', { tenant }),
  n('sqs:other-tenant', 'sqs', 'mega-org-1-q-1', { tenant: 'bu-1' }),
]

const edges: ArchEdge[] = [
  e('a1', 'role:a', 's3:bkt-1', 'allow', 'IAM Allow s3:*'),
  e('a2', 'role:a', 's3:bkt-2', 'allow', 'IAM Allow s3:*'),
  e('a3', 'role:a', 'sqs:q-1', 'allow', 'IAM Allow sqs:*'),
  e('a4', 'role:a', 'sqs:q-2', 'allow', 'IAM Allow sqs:*'),
  e('i1', 'ec2:proxy-1', 'role:a', 'identity', 'instance profile'),
  e('i2', 'ec2:proxy-2', 'role:a', 'identity', 'instance profile'),
  // role:b only Allows lonely bucket — different topology vs nothing to twin with
  e('a5', 'role:b', 's3:lonely', 'allow', 'IAM Allow s3:GetObject'),
]

function fail(msg: string): never {
  console.error(msg)
  process.exit(1)
}

if (siblingNamePrefix('mega-org-0-bkt-1') !== 'mega-org-0-bkt') {
  fail('name prefix should strip trailing -N')
}

const byId = new Map(nodes.map((x) => [x.id, x]))
const sig1 = edgePatternSignature('s3:bkt-1', edges, byId)
const sig2 = edgePatternSignature('s3:bkt-2', edges, byId)
if (sig1 !== sig2) fail(`bucket twins should share edge signature\n  ${sig1}\n  ${sig2}`)

const collapsed = collapseSiblingStacks(nodes, edges)
const cardIds = [...collapsed.stacksByCardId.keys()].sort()
if (cardIds.length !== 3) {
  fail(`expected 3 stacks (s3/sqs/ec2), got ${cardIds.length}: ${cardIds.join(',')}`)
}

for (const cardId of cardIds) {
  const size = stackSizeForNode(cardId, collapsed.stacksByCardId)
  if (size !== 2) fail(`${cardId} should be ×2, got ${size}`)
}

const s3Card = [...collapsed.stacksByCardId.values()].find((s) => s.kind === 's3')
if (!s3Card) fail('missing s3 stack')
if ((s3Card.card.alerts ?? []).length !== 2) {
  fail('s3 stack must roll up both findings')
}
if (!collapsed.nodes.some((x) => x.id === s3Card.card.id)) {
  fail('collapsed draw list must include s3 card')
}
if (collapsed.nodes.some((x) => x.id === 's3:bkt-1' || x.id === 's3:bkt-2')) {
  fail('individual buckets must hide while stacked')
}

// IAM roles never collapse even with matching prefixes
if (collapsed.memberStackKey.has('role:a') || collapsed.memberStackKey.has('role:b')) {
  fail('IAM roles must not enter sibling stacks')
}

// Other-tenant queue stays solo
if (collapsed.memberStackKey.has('sqs:other-tenant')) {
  fail('cross-tenant queues must not stack with bu-0')
}
if (!collapsed.nodes.some((x) => x.id === 'sqs:other-tenant')) {
  fail('other-tenant queue must remain visible')
}

// Expand restores individuals
const expanded = collapseSiblingStacks(
  nodes,
  edges,
  new Set([s3Card.key]),
)
if (expanded.stacksByCardId.has(stackCardId(s3Card.key))) {
  fail('expanded s3 stack must not keep a card')
}
if (
  !expanded.nodes.some((x) => x.id === 's3:bkt-1') ||
  !expanded.nodes.some((x) => x.id === 's3:bkt-2')
) {
  fail('expand must restore bucket individuals')
}

// Divergent Allow topology: twin buckets where only one has an extra Allow stay apart
const divergentNodes: ArchNode[] = [
  n('s3:d1', 's3', 'twin-bkt-1', { tenant }),
  n('s3:d2', 's3', 'twin-bkt-2', { tenant }),
  n('role:d', 'iam-role', 'twin-role', { tenant }),
  n('sqs:extra', 'sqs', 'twin-extra', { tenant }),
]
const divergentEdges: ArchEdge[] = [
  e('d1', 'role:d', 's3:d1', 'allow', 'IAM Allow s3:*'),
  e('d2', 'role:d', 's3:d2', 'allow', 'IAM Allow s3:*'),
  e('d3', 'role:d', 'sqs:extra', 'allow', 'IAM Allow sqs:*'),
  // only d1 also receives a direct traffic edge — different signature
  e('t1', 'users', 's3:d1', 'traffic', 'public read'),
]
const users = n('users', 'users', 'Internet')
const div = collapseSiblingStacks([...divergentNodes, users], divergentEdges)
if (div.memberStackKey.has('s3:d1') || div.memberStackKey.has('s3:d2')) {
  fail('divergent edge pattern must refuse collapse')
}

console.log(
  `ok architecture-map collapse ×N (stacks=${cardIds.length} alerts-rolled=${(s3Card.card.alerts ?? []).length})`,
)

// Stack click: expand outside Trace Path, pick (A/B) inside it, re-collapse after expand
const s3CardId = s3Card.card.id
const outside = stackClickAction(s3CardId, collapsed.stacksByCardId, false)
if (outside.type !== 'expand' || outside.key !== s3Card.key) {
  fail('click on a stack card outside Trace Path must expand that stack')
}
const inTrace = stackClickAction(s3CardId, collapsed.stacksByCardId, true)
if (inTrace.type !== 'pick') {
  fail('click on a stack card in Trace Path must pick it as an endpoint')
}
if (stackClickAction('sqs:other-tenant', collapsed.stacksByCardId, false).type !== 'pick') {
  fail('click on a non-stack node is never an expand')
}

const openKeys = expandStack(new Set(), s3Card.key)
const reopened = collapseSiblingStacks(nodes, edges, openKeys)
if (reopened.stacksByCardId.has(s3CardId)) fail('expandStack must drop the card')
if (expandedStackKeyForNode('s3:bkt-1', reopened.memberStackKey, openKeys) !== s3Card.key) {
  fail('an expanded member must report its stack key')
}
if (expandedStackKeyForNode('s3:bkt-1', collapsed.memberStackKey, new Set()) !== null) {
  fail('a collapsed member must not offer re-collapse')
}
if (expandedStackKeyForNode('sqs:other-tenant', reopened.memberStackKey, openKeys) !== null) {
  fail('a solo node must not offer re-collapse')
}
const closedKeys = collapseStack(openKeys, s3Card.key)
if (closedKeys.size !== 0 || openKeys.size !== 1) {
  fail('collapseStack must return a new set without the key')
}
const recollapsed = collapseSiblingStacks(nodes, edges, closedKeys)
if (!recollapsed.stacksByCardId.has(s3CardId)) {
  fail('re-collapse must bring the ×N card back')
}

// A stack card is a usable Trace Path endpoint once cards join the node list
const traceNodes = [
  n('alb:web', 'ec2', 'web-lb', { vpcId: vpc, tenant }),
  n('ec2:web-1', 'ec2', 'web-1', { vpcId: vpc, tenant }),
  n('ec2:web-2', 'ec2', 'web-2', { vpcId: vpc, tenant }),
]
const traceEdges: ArchEdge[] = [
  e('w1', 'alb:web', 'ec2:web-1', 'traffic', 'tg web-1'),
  e('w2', 'alb:web', 'ec2:web-2', 'traffic', 'tg web-2'),
]
const traceCollapsed = collapseSiblingStacks(traceNodes, traceEdges)
const webCard = [...traceCollapsed.stacksByCardId.values()].find(
  (st) => st.kind === 'ec2',
)
if (!webCard) fail('web twins should collapse for the trace check')
const withCards = withStackCards(traceNodes, traceCollapsed.stacksByCardId)
if (!withCards.some((x) => x.id === webCard.card.id)) {
  fail('withStackCards must include collapsed cards')
}
const traced = traceArchitecturePath(withCards, traceCollapsed.edges, {
  sourceId: 'alb:web',
  destId: webCard.card.id,
  protocol: 'TCP',
  port: 443,
})
if (!traced.reachable || !traced.pathNodeIds.has(webCard.card.id)) {
  fail(`trace to a stack card should walk the remapped edge (reachable=${traced.reachable})`)
}

console.log('ok architecture-map stack click / re-collapse / trace endpoint')
