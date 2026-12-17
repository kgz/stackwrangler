/**
 * Pure unit for bin/architecture-map-node-tree-smoke.sh — tree grouping,
 * expand-to-selection, and filter-hide clears selection (#920).
 */
import {
  ARCH_TREE_ACCOUNT_ID,
  buildArchitectureNodeTree,
  idInVisibleNodes,
  treeExpandKeysForSelection,
  vpcLabelMap,
} from '../src/lib/architectureMapNodeTree'
import type { ArchNode } from '../src/lib/topology'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function node(
  partial: Pick<ArchNode, 'id' | 'kind' | 'layer' | 'label'> &
    Partial<ArchNode>,
): ArchNode {
  return {
    meta: [],
    ...partial,
  }
}

const vpcA = 'vpc-aaa'
const vpcB = 'vpc-bbb'

const sample: ArchNode[] = [
  node({
    id: 'users',
    kind: 'users',
    layer: 'edge',
    label: 'Internet',
  }),
  node({
    id: 'alb:a',
    kind: 'alb',
    layer: 'networking',
    label: 'alb-a',
    vpcId: vpcA,
  }),
  node({
    id: 'ecs:a',
    kind: 'ecs-cluster',
    layer: 'compute',
    label: 'ecs-a',
    vpcId: vpcA,
  }),
  node({
    id: 'sqs:b',
    kind: 'sqs',
    layer: 'messaging',
    label: 'q-b',
    vpcId: vpcB,
    tenant: 't0001',
  }),
  node({
    id: 's3:shared',
    kind: 's3',
    layer: 'data',
    label: 'shared-bucket',
  }),
  node({
    id: 'role:task',
    kind: 'iam-role',
    layer: 'identity',
    label: 'task-role',
  }),
]

const labels = vpcLabelMap(
  [
    node({
      id: `vpc:${vpcA}`,
      kind: 'vpc',
      layer: 'networking',
      label: 'platform-vpc',
      vpcId: vpcA,
    }),
    node({
      id: `vpc:${vpcB}`,
      kind: 'vpc',
      layer: 'networking',
      label: 'tenant-vpc',
      vpcId: vpcB,
    }),
  ],
  [],
)

const tree = buildArchitectureNodeTree(sample, labels)
if (tree.length !== 3) {
  fail(`expected 3 VPC/account groups, got ${tree.length}`)
}
if (tree[0].id !== vpcA || tree[0].label !== 'platform-vpc') {
  fail(`first group should be platform-vpc, got ${tree[0].id}/${tree[0].label}`)
}
if (tree[1].id !== vpcB || tree[1].label !== 'tenant-vpc') {
  fail(`second group should be tenant-vpc`)
}
if (tree[2].id !== ARCH_TREE_ACCOUNT_ID) {
  fail(`last group should be Account`)
}

const platformLayers = tree[0].layers.map((l) => l.layer).join(',')
if (platformLayers !== 'networking,compute') {
  fail(`platform layers order: ${platformLayers}`)
}

const accountKinds = tree[2].layers.flatMap((l) => l.nodes.map((n) => n.kind))
if (!accountKinds.includes('users') || !accountKinds.includes('s3')) {
  fail(`Account group missing global nodes: ${accountKinds.join(',')}`)
}

const expand = treeExpandKeysForSelection(tree, 'sqs:b')
if (expand.vpcIds[0] !== vpcB || expand.layerIds[0] !== `${vpcB}:messaging`) {
  fail(`expand keys for sqs:b: ${JSON.stringify(expand)}`)
}

const tenantVisible = sample.filter(
  (n) => n.kind === 'users' || n.tenant === 't0001',
)
const tenantTree = buildArchitectureNodeTree(tenantVisible, labels)
if (tenantTree.some((g) => g.id === vpcA)) {
  fail('tenant filter must drop platform VPC group')
}
if (!tenantTree.some((g) => g.id === vpcB)) {
  fail('tenant filter must keep tenant VPC')
}

if (idInVisibleNodes('alb:a', tenantVisible)) {
  fail('alb:a must not be visible under tenant filter')
}
if (!idInVisibleNodes('sqs:b', tenantVisible)) {
  fail('sqs:b must stay visible under tenant filter')
}
if (!idInVisibleNodes(null, tenantVisible)) {
  fail('null selection is always “visible”')
}

// Layer hide: compute off → ecs gone → selection should clear.
const noCompute = sample.filter((n) => n.layer !== 'compute')
if (idInVisibleNodes('ecs:a', noCompute)) {
  fail('ecs:a must clear when compute layer hidden')
}

console.log(
  `ok architecture-map node tree (groups=${tree.length} platform=${tree[0].layers.length} layers account=${tree[2].layers.flatMap((l) => l.nodes).length} nodes)`,
)
