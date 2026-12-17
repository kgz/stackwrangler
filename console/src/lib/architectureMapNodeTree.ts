import type { ArchLayer, ArchNode } from './topology'

const LAYER_ORDER: ArchLayer[] = [
  'edge',
  'networking',
  'compute',
  'data',
  'messaging',
  'identity',
]

const LAYER_LABEL: Record<ArchLayer, string> = {
  edge: 'Edge',
  networking: 'Networking',
  compute: 'Compute',
  data: 'Data',
  messaging: 'Messaging',
  identity: 'Identity',
}

export const ARCH_TREE_ACCOUNT_ID = 'account'

export type ArchTreeLayerGroup = {
  id: string
  layer: ArchLayer
  label: string
  nodes: ArchNode[]
}

export type ArchTreeVpcGroup = {
  id: string
  label: string
  layers: ArchTreeLayerGroup[]
}

/** Resolve display labels for VPC ids present on visible nodes. */
export function vpcLabelMap(
  allNodes: ArchNode[],
  vpcs: Array<{ VpcId?: string; Tags?: Array<{ Key?: string; Value?: string }> }>,
): Map<string, string> {
  const map = new Map<string, string>()
  for (const n of allNodes) {
    if (n.kind === 'vpc' && n.vpcId) {
      map.set(n.vpcId, n.label)
    }
  }
  for (const v of vpcs) {
    const id = v.VpcId
    if (!id || map.has(id)) continue
    const name = v.Tags?.find((t) => t.Key === 'Name')?.Value
    map.set(id, name || id)
  }
  return map
}

/**
 * Group visible map nodes for the Architecture sidebar explorer:
 * VPC (or Account) → layer → nodes. Tenant / layer / findings filters
 * are applied by the caller via the `visible` list.
 */
export function buildArchitectureNodeTree(
  visible: ArchNode[],
  labels: Map<string, string>,
): ArchTreeVpcGroup[] {
  const byVpc = new Map<string, ArchNode[]>()
  for (const n of visible) {
    const key = n.vpcId || ARCH_TREE_ACCOUNT_ID
    const list = byVpc.get(key) ?? []
    list.push(n)
    byVpc.set(key, list)
  }

  const vpcIds = [...byVpc.keys()].sort((a, b) => {
    if (a === ARCH_TREE_ACCOUNT_ID) return 1
    if (b === ARCH_TREE_ACCOUNT_ID) return -1
    const la = labels.get(a) ?? a
    const lb = labels.get(b) ?? b
    return la.localeCompare(lb)
  })

  return vpcIds.map((vpcId) => {
    const nodes = byVpc.get(vpcId) ?? []
    const byLayer = new Map<ArchLayer, ArchNode[]>()
    for (const n of nodes) {
      const list = byLayer.get(n.layer) ?? []
      list.push(n)
      byLayer.set(n.layer, list)
    }
    const layers: ArchTreeLayerGroup[] = LAYER_ORDER.filter((layer) =>
      byLayer.has(layer),
    ).map((layer) => {
      const layerNodes = [...(byLayer.get(layer) ?? [])].sort((a, b) =>
        a.label.localeCompare(b.label),
      )
      return {
        id: `${vpcId}:${layer}`,
        layer,
        label: LAYER_LABEL[layer],
        nodes: layerNodes,
      }
    })
    return {
      id: vpcId,
      label:
        vpcId === ARCH_TREE_ACCOUNT_ID
          ? 'Account'
          : (labels.get(vpcId) ?? vpcId),
      layers,
    }
  })
}

/** Paths to expand so `selectedId` is visible in the tree. */
export function treeExpandKeysForSelection(
  tree: ArchTreeVpcGroup[],
  selectedId: string | null,
): { vpcIds: string[]; layerIds: string[] } {
  if (!selectedId) return { vpcIds: [], layerIds: [] }
  for (const vpc of tree) {
    for (const layer of vpc.layers) {
      if (layer.nodes.some((n) => n.id === selectedId)) {
        return { vpcIds: [vpc.id], layerIds: [layer.id] }
      }
    }
  }
  return { vpcIds: [], layerIds: [] }
}

/** True when selection/hover id is still among currently visible nodes. */
export function idInVisibleNodes(
  id: string | null,
  visible: ReadonlyArray<{ id: string }>,
): boolean {
  if (!id) return true
  return visible.some((n) => n.id === id)
}
