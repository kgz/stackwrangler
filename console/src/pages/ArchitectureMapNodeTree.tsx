import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import {
  ARCH_TREE_ACCOUNT_ID,
  buildArchitectureNodeTree,
  treeExpandKeysForSelection,
  vpcLabelMap,
  type ArchTreeVpcGroup,
} from '../lib/architectureMapNodeTree'
import type { AccountTopology, ArchNode } from '../lib/topology'

type Props = {
  visible: ArchNode[]
  topo: AccountTopology | null
  selectedId: string | null
  /** Sidebar pick — parent should select and center the canvas on the node. */
  onSelect: (id: string) => void
}

function kindShort(kind: ArchNode['kind']): string {
  switch (kind) {
    case 'users':
      return 'Net'
    case 'ecs-cluster':
      return 'ECS'
    case 'iam-role':
      return 'Role'
    case 'iam-user':
      return 'User'
    case 'route53':
      return 'R53'
    case 'iam-allows':
      return 'Allow'
    default:
      return kind.toUpperCase()
  }
}

export function ArchitectureMapNodeTree({
  visible,
  topo,
  selectedId,
  onSelect,
}: Props) {
  const labels = useMemo(
    () => vpcLabelMap(topo?.nodes ?? [], topo?.vpcs ?? []),
    [topo?.nodes, topo?.vpcs],
  )
  const tree = useMemo(
    () => buildArchitectureNodeTree(visible, labels),
    [visible, labels],
  )

  const [openVpcs, setOpenVpcs] = useState<Set<string>>(() => new Set())
  const [openLayers, setOpenLayers] = useState<Set<string>>(() => new Set())
  const seeded = useRef(false)

  useEffect(() => {
    if (seeded.current || tree.length === 0) return
    seeded.current = true
    const first = tree[0]
    setOpenVpcs(new Set([first.id]))
    setOpenLayers(new Set(first.layers.map((l) => l.id)))
  }, [tree])

  useEffect(() => {
    const keys = treeExpandKeysForSelection(tree, selectedId)
    if (keys.vpcIds.length === 0) return
    setOpenVpcs((cur) => {
      const next = new Set(cur)
      for (const id of keys.vpcIds) next.add(id)
      return next
    })
    setOpenLayers((cur) => {
      const next = new Set(cur)
      for (const id of keys.layerIds) next.add(id)
      return next
    })
  }, [tree, selectedId])

  const selectedBtnRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    selectedBtnRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  function toggleVpc(id: string) {
    setOpenVpcs((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleLayer(id: string) {
    setOpenLayers((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <aside
      className="arch-tree"
      aria-label="Topology explorer"
      data-testid="arch-node-tree"
    >
      <div className="arch-tree-head">Nodes</div>
      {tree.length === 0 ? (
        <p className="arch-tree-empty">No nodes match the current filters.</p>
      ) : (
        tree.map((vpc) => (
          <VpcSection
            key={vpc.id}
            group={vpc}
            open={openVpcs.has(vpc.id)}
            openLayers={openLayers}
            selectedId={selectedId}
            selectedBtnRef={selectedBtnRef}
            onToggleVpc={() => toggleVpc(vpc.id)}
            onToggleLayer={toggleLayer}
            onSelect={onSelect}
          />
        ))
      )}
    </aside>
  )
}

function VpcSection({
  group,
  open,
  openLayers,
  selectedId,
  selectedBtnRef,
  onToggleVpc,
  onToggleLayer,
  onSelect,
}: {
  group: ArchTreeVpcGroup
  open: boolean
  openLayers: Set<string>
  selectedId: string | null
  selectedBtnRef: RefObject<HTMLButtonElement | null>
  onToggleVpc: () => void
  onToggleLayer: (id: string) => void
  onSelect: (id: string) => void
}) {
  const count = group.layers.reduce((n, l) => n + l.nodes.length, 0)
  const title =
    group.id === ARCH_TREE_ACCOUNT_ID ? group.label : `VPC · ${group.label}`

  return (
    <div className="arch-tree-section">
      <button
        type="button"
        className="arch-tree-summary"
        aria-expanded={open}
        onClick={onToggleVpc}
      >
        <span className={`caret${open ? '' : ' is-closed'}`} aria-hidden="true">
          ▾
        </span>
        <span className="arch-tree-section-label">{title}</span>
        <span className="arch-tree-count">{count}</span>
      </button>
      {open
        ? group.layers.map((layer) => {
            const layerOpen = openLayers.has(layer.id)
            return (
              <div key={layer.id} className="arch-tree-section arch-tree-layer">
                <button
                  type="button"
                  className="arch-tree-summary"
                  aria-expanded={layerOpen}
                  onClick={() => onToggleLayer(layer.id)}
                >
                  <span
                    className={`caret${layerOpen ? '' : ' is-closed'}`}
                    aria-hidden="true"
                  >
                    ▾
                  </span>
                  <span className="arch-tree-section-label">{layer.label}</span>
                  <span className="arch-tree-count">{layer.nodes.length}</span>
                </button>
                {layerOpen
                  ? layer.nodes.map((n) => {
                      const active = selectedId === n.id
                      return (
                        <button
                          key={n.id}
                          type="button"
                          ref={active ? selectedBtnRef : undefined}
                          className={`arch-tree-link${active ? ' active' : ''}`}
                          aria-current={active ? 'true' : undefined}
                          title={n.label}
                          onClick={() => onSelect(n.id)}
                        >
                          <span className="arch-tree-kind">{kindShort(n.kind)}</span>
                          <span className="arch-tree-node-label">{n.label}</span>
                        </button>
                      )
                    })
                  : null}
              </div>
            )
          })
        : null}
    </div>
  )
}
